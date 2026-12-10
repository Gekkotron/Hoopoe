// Minimal shape of the non-standard webkit FileSystem entry API (not in lib.dom).
interface FsEntry {
  isFile: boolean;
  isDirectory: boolean;
  file: (ok: (file: File) => void, err: () => void) => void;
  createReader: () => {
    readEntries: (ok: (entries: FsEntry[]) => void, err: () => void) => void;
  };
}
type EntryItem = Omit<DataTransferItem, 'webkitGetAsEntry'> & { webkitGetAsEntry?: () => FsEntry | null };

// Recursively collects all File objects from a drag-and-drop DataTransfer,
// walking into any subdirectories via the webkit entry API. Files that never
// resolve (e.g. permissions errors) are silently dropped — the caller sees
// only what it can actually read.
export async function collectDroppedFiles(dt: DataTransfer): Promise<File[]> {
  const collected: File[] = [];
  const items = dt.items;
  const hasItemsApi = items && items.length > 0 &&
    typeof (items[0] as EntryItem | undefined)?.webkitGetAsEntry === 'function';

  if (hasItemsApi) {
    const walk = async (entry: FsEntry | null | undefined): Promise<void> => {
      if (!entry) return;
      if (entry.isFile) {
        await new Promise<void>((resolve) => {
          entry.file(
            (file: File) => { collected.push(file); resolve(); },
            () => resolve(),
          );
        });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        await new Promise<void>((resolve) => {
          const readBatch = () => {
            reader.readEntries(
              async (entries: FsEntry[]) => {
                if (entries.length === 0) return resolve();
                for (const child of entries) await walk(child);
                readBatch();
              },
              () => resolve(),
            );
          };
          readBatch();
        });
      }
    };
    for (let i = 0; i < items.length; i++) {
      await walk((items[i] as EntryItem).webkitGetAsEntry?.());
    }
  }

  if (collected.length === 0 && dt.files && dt.files.length > 0) {
    collected.push(...Array.from(dt.files));
  }
  return collected;
}
