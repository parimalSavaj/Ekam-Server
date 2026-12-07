/**
 * Where source files live in object storage. The keys never contain the user's file name, so they are
 * always safe for object storage.
 *
 * A file is uploaded to a temporary key first. Only when the user confirms it is copied to its permanent
 * key. A bucket lifecycle rule on the TEMPORARY_PREFIX deletes files that were never confirmed.
 */
export class SourceStorageKeyMapper {
  /** Keep in step with the lifecycle rule the storage setup creates for this prefix. */
  static readonly TEMPORARY_PREFIX = "tmp/";

  private constructor() {}

  static temporary(knowledgeBaseId: string, uploadId: string): string {
    return `${SourceStorageKeyMapper.TEMPORARY_PREFIX}${knowledgeBaseId}/${uploadId}`;
  }

  static permanent(knowledgeBaseId: string, sourceId: string): string {
    return `knowledge-bases/${knowledgeBaseId}/sources/${sourceId}`;
  }
}
