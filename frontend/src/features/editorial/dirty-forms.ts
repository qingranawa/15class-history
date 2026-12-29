/** Memory-only edit baselines. No form contents enter storage, logs or network.
 * A snapshot belongs to exactly one mounted form; committing one never clears
 * another. Keep the submitted baseline if input changes during the write.
 */
type Scope = symbol;
type FormEntry = {
  baseline: string;
  touched: boolean;
  generation: number;
  committed: number;
};
type ManualEntry = { generation: number };
export type DirtySnapshot = {
  form: HTMLFormElement | undefined;
  generation: number;
  submitted: string | undefined;
  manual: number | undefined;
  scope: Scope;
  sequence: number;
  entry: FormEntry | undefined;
};

// Never retain password characters. An entered password gets a memory-only
// change nonce: nonempty-to-nonempty edits cannot be mistaken for the same value.
const passwordEpoch = new WeakMap<HTMLInputElement, number>();
let passwordCounter = 0;
const snapshot = (form: HTMLFormElement) =>
  JSON.stringify([
    Array.from(form.elements).flatMap((element) => {
      if (element.closest("[data-dirty-ignore]")) return [];
      if (element instanceof HTMLInputElement) {
        if (
          ["submit", "button", "reset", "image", "search"].includes(
            element.type,
          )
        )
          return [];
        return [
          [
            element.name,
            element.type,
            element.type === "checkbox" || element.type === "radio"
              ? [element.value, element.checked]
              : element.type === "file"
                ? Array.from(element.files ?? []).map((file) => [
                    file.name,
                    file.size,
                    file.lastModified,
                  ])
                : element.type === "password"
                  ? element.value
                    ? (passwordEpoch.get(element) ?? 0)
                    : null
                  : element.value,
          ],
        ];
      }
      if (
        element instanceof HTMLTextAreaElement ||
        element instanceof HTMLSelectElement
      )
        return [[element.name, element.value]];
      return [];
    }),
    Array.from(
      form.querySelectorAll<HTMLElement>(
        '[role="combobox"]:not(select),[contenteditable="true"]',
      ),
    )
      .filter((element) => !element.closest("[data-dirty-ignore]"))
      .map((element) => [
        element.getAttribute("aria-label"),
        element.textContent,
      ]),
  ]);

export class DirtyForms {
  private entries = new Map<HTMLFormElement, FormEntry>();
  private manual = new Map<Scope, ManualEntry>();
  private forms = new Map<Scope, HTMLFormElement>();
  private lastSuccess = new Map<Scope, DirtySnapshot>();
  private generation = 0;
  private sequence = 0;
  active: HTMLFormElement | undefined;
  private eventId = 0;
  private activeFocus: HTMLFormElement | undefined;

  register(form: HTMLFormElement) {
    if (!this.entries.has(form))
      this.entries.set(form, {
        baseline: snapshot(form),
        touched: false,
        generation: 0,
        committed: 0,
      });
  }
  observe(root: ParentNode) {
    root
      .querySelectorAll<HTMLFormElement>("form.editorial-form")
      .forEach((form) => this.register(form));
    this.prune();
  }
  prune() {
    for (const form of this.entries.keys())
      if (!form.isConnected) this.entries.delete(form);
    for (const [scope, form] of this.forms)
      if (!form.isConnected) this.forms.delete(scope);
  }
  // Capture before React handlers so even the first edit has its original value.
  capture(event: Event, edit = false) {
    const target = event.target instanceof Element ? event.target : undefined;
    let form = target?.closest("form") ?? undefined;
    if (!form && target?.closest('[role="option"],[role="listbox"]'))
      form = this.activeFocus;
    if (form && !form.isConnected) form = undefined;
    if (form) {
      this.register(form);
      if (event.type === "focusin") this.activeFocus = form;
      if (
        !edit &&
        !this.entries.get(form)!.touched &&
        ["focusin", "pointerdown", "keydown", "submit"].includes(event.type)
      )
        this.entries.get(form)!.baseline = snapshot(form);
    } else if (event.type === "focusin") this.activeFocus = undefined;
    this.active = form;
    const id = ++this.eventId;
    queueMicrotask(() => {
      if (id === this.eventId) this.active = undefined;
    });
    if (
      edit &&
      target instanceof HTMLInputElement &&
      target.type === "password"
    )
      passwordEpoch.set(target, ++passwordCounter);
    if (edit && form?.classList.contains("editorial-form")) this.touch(form);
  }
  touch(form: HTMLFormElement) {
    this.register(form);
    const entry = this.entries.get(form)!;
    entry.touched = true;
    entry.generation = ++this.generation;
  }
  markManual(scope: Scope) {
    this.manual.set(scope, { generation: ++this.generation });
  }
  clearManual(scope: Scope) {
    this.manual.delete(scope);
  }
  mark(scope: Scope) {
    const form =
      this.active ??
      this.forms.get(scope) ??
      document.activeElement?.closest("form") ??
      undefined;
    if (form?.isConnected) {
      this.forms.set(scope, form);
      this.touch(form);
    } else this.manual.set(scope, { generation: ++this.generation });
  }
  isDirty(form?: HTMLFormElement): boolean {
    this.prune();
    if (form) {
      const entry = this.entries.get(form);
      return (
        (!!entry && entry.touched && entry.baseline !== snapshot(form)) ||
        [...this.manual.keys()].some((scope) => this.forms.get(scope) === form)
      );
    }
    return (
      this.manual.size > 0 ||
      [...this.entries].some(
        ([key, entry]) => entry.touched && entry.baseline !== snapshot(key),
      )
    );
  }
  begin(scope: Scope, exactForm?: HTMLFormElement): DirtySnapshot {
    const candidate = exactForm ?? this.active ?? this.forms.get(scope);
    const form = candidate?.isConnected ? candidate : undefined;
    if (form) {
      this.register(form);
      this.forms.set(scope, form);
    }
    return {
      form,
      generation: form ? this.entries.get(form)!.generation : this.generation,
      submitted: form ? snapshot(form) : undefined,
      manual: this.manual.get(scope)?.generation,
      scope,
      sequence: ++this.sequence,
      entry: form ? this.entries.get(form) : undefined,
    };
  }
  hasNewer(token: DirtySnapshot): boolean {
    const entry = token.entry;
    return (
      (!!entry &&
        !!token.form &&
        entry.generation > token.generation &&
        snapshot(token.form) !== token.submitted) ||
      (this.manual.get(token.scope)?.generation ?? 0) > (token.manual ?? 0)
    );
  }
  // The successful response alone does not commit the draft; caller can wait
  // for required read-back or multi-step completion and explicitly acknowledge.
  success(token: DirtySnapshot) {
    this.lastSuccess.set(token.scope, token);
  }
  commit(token: DirtySnapshot) {
    const { form, scope } = token;
    if (form?.isConnected) {
      const entry = this.entries.get(form);
      if (entry && entry.committed <= token.sequence) {
        entry.committed = token.sequence;
        // Disabled fields are included in snapshot, so save-time disabling is
        // not mistaken for editing. A newer event preserves the newer draft.
        const newer = entry.generation > token.generation;
        entry.baseline = newer
          ? (token.submitted ?? entry.baseline)
          : snapshot(form);
        entry.touched = newer && entry.baseline !== snapshot(form);
      }
    }
    if (this.manual.get(scope)?.generation === token.manual)
      this.manual.delete(scope);
    if (this.lastSuccess.get(scope) === token) this.lastSuccess.delete(scope);
    return (
      !this.hasNewer(token) &&
      !this.manual.has(scope) &&
      (!form || !this.isDirty(form))
    );
  }
  clear(scope: Scope) {
    const token = this.lastSuccess.get(scope);
    if (token) {
      this.commit(token);
      return;
    }
    const bound = this.active ?? this.forms.get(scope);
    if (bound?.isConnected) {
      this.register(bound);
      const entry = this.entries.get(bound)!;
      entry.baseline = snapshot(bound);
      entry.touched = false;
    }
    this.manual.delete(scope);
  }
  reset(form: HTMLFormElement) {
    const entry = this.entries.get(form);
    if (!entry) return;
    const generation = entry.generation;
    requestAnimationFrame(() => {
      if (form.isConnected && entry.generation === generation && !entry.touched)
        entry.baseline = snapshot(form);
    });
  }
  discardForm(form: HTMLFormElement): boolean {
    if (!form.isConnected) return false;
    const entry = this.entries.get(form);
    if (entry) {
      entry.baseline = snapshot(form);
      entry.touched = false;
      for (const [scope, associated] of this.forms)
        if (associated === form) {
          this.manual.delete(scope);
          this.lastSuccess.delete(scope);
        }
    }
    return true;
  }
  discardCurrent(): boolean {
    return this.active ? this.discardForm(this.active) : false;
  }
  currentIsDirty(): boolean {
    return this.active?.isConnected
      ? this.isDirty(this.active)
      : this.isDirty();
  }
  discardAll() {
    this.prune();
    for (const [form, entry] of this.entries) {
      entry.baseline = snapshot(form);
      entry.touched = false;
    }
    this.manual.clear();
    this.lastSuccess.clear();
  }
  release(scope: Scope) {
    this.forms.delete(scope);
    this.lastSuccess.delete(scope);
    this.manual.delete(scope);
  }
  clearAll() {
    this.entries.clear();
    this.forms.clear();
    this.manual.clear();
    this.lastSuccess.clear();
    this.active = undefined;
    this.activeFocus = undefined;
  }
}
