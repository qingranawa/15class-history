// Reuse the previously reviewed geometric, overlap and clipping assertions.
export function inspectLayout() {
  const visible = (element) => {
    for (
      let ancestor = element;
      ancestor && ancestor !== document.documentElement;
      ancestor = ancestor.parentElement
    ) {
      const style = getComputedStyle(ancestor);
      if (
        ancestor.hidden ||
        style.display === "none" ||
        ["hidden", "collapse"].includes(style.visibility) ||
        Number(style.opacity) === 0
      )
        return false;
    }
    return true;
  };
  const insideIntentionalScroll = (element) => {
    for (
      let parent = element.parentElement;
      parent && parent !== document.body;
      parent = parent.parentElement
    ) {
      const style = getComputedStyle(parent);
      if (
        parent.matches("[data-ci-allow-scroll]") ||
        ["auto", "scroll"].includes(style.overflowX)
      )
        return true;
    }
    return false;
  };
  const intentionalClip = (element) =>
    element.matches(
      "[data-ci-allow-clip], .is-truncated, .editorial-card__preview, .result-preview, .timeline-event-copy .content.is-overflowing",
    );
  const intentionalOverlap = (element) =>
    element.closest(
      "[data-ci-allow-overlap], .history-modal, .modal-overlay, .dropdown-menu, .grade-submenu, .tooltip, .popover",
    );
  const describe = (element) => ({
    tag: element.tagName.toLowerCase(),
    id: element.id || null,
    className: String(element.className || "").slice(0, 100),
  });
  const elements = [...document.body.querySelectorAll("*")];
  const offenders = elements.flatMap((element) => {
    if (!visible(element) || insideIntentionalScroll(element)) return [];
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) return [];
    const position = getComputedStyle(element).position;
    const isViewportControl = ["fixed", "sticky"].includes(position);
    if (
      box.left < -1 ||
      box.right > innerWidth + 1 ||
      (isViewportControl && (box.top < -1 || box.bottom > innerHeight + 1))
    ) {
      return [
        {
          tag: element.tagName.toLowerCase(),
          id: element.id || null,
          className: String(element.className || "").slice(0, 100),
          bounds: {
            left: Math.round(box.left),
            right: Math.round(box.right),
            top: Math.round(box.top),
            bottom: Math.round(box.bottom),
          },
          position,
        },
      ];
    }
    return [];
  });
  const containerOverflows = elements.flatMap((element) => {
    if (
      !visible(element) ||
      [document.body, document.documentElement].includes(element) ||
      insideIntentionalScroll(element)
    )
      return [];
    if (
      element.matches("#mainContent.container, .info-page-container") &&
      element.querySelector(":scope > .page-nav")
    )
      return [];
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    if (
      !box.width ||
      style.overflowX !== "visible" ||
      element.scrollWidth <= element.clientWidth + 1
    )
      return [];
    return [
      {
        id: element.id || null,
        className: String(element.className || "").slice(0, 100),
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
      },
    ];
  });
  const clippedText = elements.flatMap((element) => {
    if (
      !visible(element) ||
      !element.textContent?.trim() ||
      insideIntentionalScroll(element) ||
      intentionalClip(element)
    )
      return [];
    const style = getComputedStyle(element);
    const hasClip =
      ["hidden", "clip"].includes(style.overflowX) ||
      ["hidden", "clip"].includes(style.overflowY) ||
      style.textOverflow === "ellipsis" ||
      Number.parseInt(style.webkitLineClamp, 10) > 0;
    const measuredClip =
      element.scrollWidth > element.clientWidth + 1 ||
      element.scrollHeight > element.clientHeight + 1;
    if (!hasClip || !measuredClip) return [];
    return [
      {
        id: element.id || null,
        className: String(element.className || "").slice(0, 100),
        client: { width: element.clientWidth, height: element.clientHeight },
        scroll: { width: element.scrollWidth, height: element.scrollHeight },
      },
    ];
  });
  const invisibleControls = elements.flatMap((element) => {
    if (
      !element.matches(
        "button, input, select, textarea, a[href], [role=button]",
      ) ||
      !visible(element)
    )
      return [];
    if (element.closest("[aria-hidden=true], [inert]")) return [];
    const box = element.getBoundingClientRect();
    if (box.width > 1 && box.height > 1) return [];
    return [describe(element)];
  });
  const obscuredControls = elements.flatMap((element) => {
    if (
      !element.matches(
        "button, input, select, textarea, a[href], [role=button]",
      ) ||
      !visible(element)
    )
      return [];
    if (
      element.closest("[aria-hidden=true], [inert]") ||
      intentionalOverlap(element)
    )
      return [];
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return [];
    const top = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    if (
      !top ||
      top === element ||
      element.contains(top) ||
      top.contains(element) ||
      intentionalOverlap(top)
    )
      return [];
    return [{ control: describe(element), coveredBy: describe(top) }];
  });
  const overlapComponents = elements.filter((element) => {
    if (
      !visible(element) ||
      insideIntentionalScroll(element) ||
      intentionalOverlap(element)
    )
      return false;
    return element.matches(
      "[data-ci-layout-component], [role=dialog], [role=menu], [role=listbox], .view-filter-panel, .search-trigger-box, .admin-sidebar, .admin-main, .modal-container, .graph-modal, .record-reader, .timeline-event-copy, .editorial-card",
    );
  });
  const unexpectedOverlaps = [];
  for (
    let leftIndex = 0;
    leftIndex < overlapComponents.length;
    leftIndex += 1
  ) {
    const left = overlapComponents[leftIndex];
    const leftBox = left.getBoundingClientRect();
    for (const right of overlapComponents.slice(leftIndex + 1)) {
      if (
        left.contains(right) ||
        right.contains(left) ||
        intentionalOverlap(right)
      )
        continue;
      const rightBox = right.getBoundingClientRect();
      const width = Math.max(
        0,
        Math.min(leftBox.right, rightBox.right) -
          Math.max(leftBox.left, rightBox.left),
      );
      const height = Math.max(
        0,
        Math.min(leftBox.bottom, rightBox.bottom) -
          Math.max(leftBox.top, rightBox.top),
      );
      const intersection = width * height;
      const smallerArea = Math.min(
        leftBox.width * leftBox.height,
        rightBox.width * rightBox.height,
      );
      if (smallerArea > 0 && intersection / smallerArea >= 0.35)
        unexpectedOverlaps.push({
          first: describe(left),
          second: describe(right),
          overlapRatio: Number((intersection / smallerArea).toFixed(2)),
        });
    }
  }
  return {
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: innerWidth,
    offenders,
    containerOverflows,
    clippedText,
    invisibleControls,
    obscuredControls,
    unexpectedOverlaps,
  };
}
