import mammoth from "mammoth";

/**
 * Reads document text without calling an AI provider or rewriting the user's
 * content. Only line endings and a leading UTF-8 BOM are normalized.
 */
export async function extractDocumentText(
  fileBytes: Uint8Array,
  fileExtension: string,
): Promise<string> {
  const extension = fileExtension.toLowerCase().replace(/^\./, "");
  let text: string;

  if (extension === "txt" || extension === "md") {
    text = new TextDecoder("utf-8").decode(fileBytes);
  } else if (extension === "docx") {
    if (fileBytes.length < 4 || fileBytes[0] !== 0x50 || fileBytes[1] !== 0x4b) {
      throw new Error("The uploaded file is not a valid DOCX archive.");
    }
    const result = await mammoth.extractRawText({buffer:Buffer.from(fileBytes)});
    text = result.value;
  } else {
    throw new Error("Only .docx, .txt, and .md files are supported.");
  }

  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!normalized.trim()) throw new Error("The document does not contain readable text.");
  return normalized;
}
