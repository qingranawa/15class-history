import { Checkbox, Input } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import { useEditor } from "./lifecycle";
import {
  awaitingPublication,
  get,
  useSave,
  type RecordRow,
} from "./record-workspace-common";
export default function PublicationForm({
  row,
  finish,
}: {
  row: RecordRow;
  finish: () => Promise<unknown>;
}) {
  const { write, clearDirty } = useEditor();
  const review = row.publication_review;
  const save = useSave(async () => {
    await finish();
    clearDirty();
  });
  if (!review || !awaitingPublication(row)) return null;
  return (
    <section
      className="editorial-form__section editorial-governance"
      aria-label="正式收录"
    >
      <h4>审核通过 · 待正式收录</h4>
      <p>
        目前仍未正式发布。依据宪章第三十条，正式收录及发布须由具有相应职权的人员办理。
        {review.major_dispute && "本次稿件涉及重大争议，须经委员会集体审议。"}
      </p>
      {review.can_publish ? (
        <form
          className="editorial-form"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const reference = get(data, "decisionReference").trim();
            if (!reference) {
              const field =
                event.currentTarget.elements.namedItem("decisionReference");
              if (field instanceof HTMLInputElement) {
                field.setCustomValidity("请填写实际正式收录依据。");
                field.reportValidity();
              }
              return;
            }
            if (
              !data.has("publicationConfirmed") ||
              (review.major_dispute && !data.has("collectiveConfirmed"))
            )
              return;
            void save.run(() =>
              write(
                `/api/records/${row.id}/publish`,
                "POST",
                {
                  decision_reference: reference,
                  publication_confirmed: true,
                  collective_confirmed: data.has("collectiveConfirmed"),
                },
                row.revision,
              ),
            );
          }}
        >
          <fieldset disabled={save.blocked}>
            <label>
              正式收录决定依据
              <Input
                name="decisionReference"
                required
                maxLength={500}
                onChange={(event) => event.currentTarget.setCustomValidity("")}
              />
            </label>
            <label className="editorial-check">
              <Checkbox name="publicationConfirmed" required />
              确认已依法依章完成正式收录手续。
            </label>
            {review.major_dispute && (
              <label className="editorial-check">
                <Checkbox name="collectiveConfirmed" required />
                确认委员会已实际完成集体审议。
              </label>
            )}
            <Button type="submit">办理正式收录与发布</Button>
          </fieldset>
          {save.note}
        </form>
      ) : (
        <p role="status">当前账户未获正式收录职权，待具备相应授权者办理。</p>
      )}
    </section>
  );
}
