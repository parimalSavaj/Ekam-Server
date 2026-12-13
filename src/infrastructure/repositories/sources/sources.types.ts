export type SourceRow = {
  id: string;
  knowledge_base_id: string;
  type: string;
  name: string;
  url: string | null;
  storage_key: string | null;
  size_bytes: number | null;
  content_type: string | null;
  status: string;
  created_at: Date;
  updated_at: Date;
};

/** Only the address, for finding a page that was already added. */
export type SourceUrlRow = {
  url: string;
};

export type SourceCountRow = {
  count: number;
};

/** Only the object storage key, for cleaning up files. */
export type SourceStorageKeyRow = {
  storage_key: string;
};
