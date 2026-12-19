import { buttonClass } from '../button-styles';
import { storeName, type ContentStoreName } from './store-name';

/**
 * "The Sheet draft and the Markdown section differ" (CS-058). It used to sit above
 * the copy and pushed the text down on every open; it now lives at the bottom of
 * the editor, after the review controls, where it is still there to read when the
 * Save button says "Make the Sheet match the Markdown" but never gets in the way.
 */
export function MismatchNotice({ sheetDraft, canEdit, onUseSheetVersion, contentStore = 'Content Studio' }: {
  contentStore?: ContentStoreName;
  sheetDraft: string;
  canEdit: boolean;
  onUseSheetVersion: () => void;
}) {
  return (
    <div className="rounded-md border border-line bg-paper p-3 text-sm">
      <p className="font-semibold">The saved draft and the Markdown section differ.</p>
      <p className="mt-1">Saving makes {storeName(contentStore)} match the Markdown.</p>
      <details className="mt-2">
        <summary className="cursor-pointer">Show the saved version</summary>
        <pre className="copy mt-2 rounded bg-card p-2 font-sans text-sm">{sheetDraft}</pre>
        {canEdit ? (
          <button type="button" className={`${buttonClass()} mt-2`} onClick={onUseSheetVersion}>
            Start from the saved version instead
          </button>
        ) : null}
      </details>
    </div>
  );
}
