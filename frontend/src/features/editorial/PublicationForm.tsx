import { lazy, Suspense, useState } from "react";
import { ApiError } from "@/api/client";
import { LoadingState } from "@/components/ui/loading-state";
import { Checkbox, Input } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import { useEditor } from "./lifecycle";
import {
  awaitingPublication,
  get,
  useSave,
  type RecordRow,
} from "./record-workspace-common";
const PublicationReauth = lazy(() => import("./PublicationReauth"));
export default function PublicationForm({
  row,
  finish,
}: {
  row: RecordRow;
  finish: () => Promise<unknown>;
}) {
  const { write, clearDirty } = useEditor();
  const review = row.publication_review;
  const [reauth, setReauth] = useState<
    "idle" | "confirm" | "cancelled" | "confirmed"
  >("idle");
  const [intent, setIntent] = useState<{ id: number; revision: number } | null>(
    null,
  );
  const stale =
    intent !== null &&
    (intent.id !== row.id || intent.revision !== row.revision);
  const save = useSave(
    async () => {
      await finish();
      clearDirty();
    },
    false,
    (error) => {
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        error.code === "REAUTH_REQUIRED" &&
        error.reauthPurpose === "publication"
      ) {
        setIntent({ id: row.id, revision: row.revision });
        setReauth("confirm");
        return true;
      }
      return false;
    },
  );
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
        <>
          <form
            className="editorial-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (stale || reauth === "confirm" || reauth === "cancelled")
                return;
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
                  onChange={(event) =>
                    event.currentTarget.setCustomValidity("")
                  }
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
              <Button
                type="submit"
                disabled={
                  stale || reauth === "confirm" || reauth === "cancelled"
                }
              >
                办理正式收录与发布
              </Button>
            </fieldset>
            {save.note}
          </form>
          {stale && (
            <p role="alert">
              稿件修订已变化，原确认不得用于新修订。请保留原依据并依既有流程重新核对。
            </p>
          )}
          {!stale && reauth === "confirm" && (
            <Suspense fallback={<LoadingState label="正在加载身份确认" />}>
              <PublicationReauth
                purpose="publication"
                confirmed={() => setReauth("confirmed")}
                cancel={() => setReauth("cancelled")}
              />
            </Suspense>
          )}
          {!stale && reauth === "cancelled" && (
            <p role="status">
              未完成身份确认，原发布表单保留。{" "}
              <Button
                type="button"
                variant="outline"
                onClick={() => setReauth("confirm")}
              >
                重新确认身份
              </Button>
            </p>
          )}
          {!stale && reauth === "confirmed" && (
            <p role="status">
              身份确认已完成。尚未发布，请核对原表单并主动再次办理正式收录与发布。
            </p>
          )}
        </>
      ) : (
        <p role="status">当前账户未获正式收录职权，待具备相应授权者办理。</p>
      )}
    </section>
  );
}
