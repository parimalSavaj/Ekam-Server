import { SourceType } from "../../../domain/enums/source-type.enum.js";

/** What an accepted file extension means for the source: its type and the content type stored with it. */
export type AcceptedFileKind = {
  type: SourceType.PDF | SourceType.TEXT_FILE;
  contentType: string;
};

// File upload accepts PDFs, and text files in the formats the pipeline will read as plain text.
// CSV is a text file here; Excel and Google Sheets are spreadsheets and belong to a later feature.
const ACCEPTED_EXTENSIONS: Readonly<Record<string, AcceptedFileKind>> = {
  pdf: { type: SourceType.PDF, contentType: "application/pdf" },
  txt: { type: SourceType.TEXT_FILE, contentType: "text/plain" },
  md: { type: SourceType.TEXT_FILE, contentType: "text/markdown" },
  markdown: { type: SourceType.TEXT_FILE, contentType: "text/markdown" },
  csv: { type: SourceType.TEXT_FILE, contentType: "text/csv" },
  json: { type: SourceType.TEXT_FILE, contentType: "application/json" },
  html: { type: SourceType.TEXT_FILE, contentType: "text/html" },
  htm: { type: SourceType.TEXT_FILE, contentType: "text/html" },
};

const MAX_FILE_NAME_LENGTH = 255;
const PDF_SIGNATURE = Buffer.from("%PDF-");

// The first two bytes of a UTF-16 text file say in which order each pair of bytes is stored.
const UTF16_LITTLE_ENDIAN_MARK = Buffer.from([0xff, 0xfe]);
const UTF16_BIG_ENDIAN_MARK = Buffer.from([0xfe, 0xff]);

// Control characters, and the invisible characters that change the reading direction of the text around
// them: with those a name can look like "invoicetxt.pdf" while it really ends in ".txt". The invisible
// joiners that Indian scripts and emoji need are not in this list, so those names stay intact.
const UNSAFE_NAME_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Maps an uploaded file to the source type and content type it is stored with. */
export class SourceFileMapper {
  /** The accepted formats, worded for error messages. Keep in step with ACCEPTED_EXTENSIONS. */
  static readonly ACCEPTED_DESCRIPTION = "PDF, TXT, Markdown, CSV, JSON or HTML";

  /**
   * How many leading bytes contentMatches needs. A binary file nearly always shows a zero byte
   * early, so a text file is checked on its first bytes only.
   */
  static readonly CONTENT_PROBE_BYTES = 8192;

  private constructor() {}

  /**
   * Maps a file name to its kind by extension. Returns null when the extension is missing or not
   * accepted. The content is checked separately, because an extension alone proves nothing.
   */
  static fromFileName(fileName: string): AcceptedFileKind | null {
    const dot = fileName.lastIndexOf(".");
    if (dot < 0 || dot === fileName.length - 1) return null;
    return ACCEPTED_EXTENSIONS[fileName.slice(dot + 1).toLowerCase()] ?? null;
  }

  /**
   * Keeps only the file name (no folders) and removes control and hidden direction characters, so
   * the stored name looks like what it is. Returns null when nothing usable is left.
   */
  static cleanFileName(originalName: string): string | null {
    const baseName = originalName.split(/[\\/]/).pop() ?? "";
    const cleaned = baseName.replace(UNSAFE_NAME_CHARACTERS, "").trim();
    if (cleaned === "" || cleaned === "." || cleaned === "..") return null;
    return cleaned.length > MAX_FILE_NAME_LENGTH ? cleaned.slice(0, MAX_FILE_NAME_LENGTH) : cleaned;
  }

  /**
   * Checks the start of a file against its kind: a PDF must start with the PDF signature, and a
   * text file must not look binary (UTF-16 text is accepted when it starts with its usual mark). Pass at least CONTENT_PROBE_BYTES bytes (or the whole file).
   */
  static contentMatches(kind: AcceptedFileKind, start: Buffer): boolean {
    if (kind.type === SourceType.PDF) {
      return start.subarray(0, PDF_SIGNATURE.length).equals(PDF_SIGNATURE);
    }
    const probe = start.subarray(0, SourceFileMapper.CONTENT_PROBE_BYTES);
    return SourceFileMapper.isMarkedUtf16(probe) ? !SourceFileMapper.hasZeroPair(probe) : !probe.includes(0);
  }

  /** Windows programs can save text as UTF-16, where half of the bytes are normally zero. */
  private static isMarkedUtf16(bytes: Buffer): boolean {
    const mark = bytes.subarray(0, 2);
    return mark.equals(UTF16_LITTLE_ENDIAN_MARK) || mark.equals(UTF16_BIG_ENDIAN_MARK);
  }

  /** True when a whole UTF-16 character is zero, which text never contains. */
  private static hasZeroPair(bytes: Buffer): boolean {
    for (let index = 0; index + 1 < bytes.length; index += 2) {
      if (bytes[index] === 0 && bytes[index + 1] === 0) return true;
    }
    return false;
  }
}
