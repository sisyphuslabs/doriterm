import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { InputBox } from "./input-box.tsx";

test("the writable card opens the system picker for multiple photos or files before the field", () => {
  const props = { draftKey: "a", onSend: () => undefined };
  const card = renderToStaticMarkup(<InputBox {...props} port={{ current: null }} />);
  expect(card).toMatch(/aria-label="Add photo or file".*<textarea/s);
  expect(card).toContain('type="file"');
  expect(card).toContain('multiple=""');
  expect(card).not.toMatch(/capture=|accept=/);
  expect(renderToStaticMarkup(<InputBox {...props} />)).not.toContain('type="file"');
});
