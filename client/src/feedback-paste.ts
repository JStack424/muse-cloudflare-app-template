/** Return only real files exposed by the browser's clipboard payload. */
export function filesFromClipboard(items: DataTransferItemList | null | undefined): File[] {
  if (!items) return [];
  const files: File[] = [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (item?.kind !== "file") continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return files;
}
