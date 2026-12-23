/** Makes the browser save `data` as a file. Must run from a user click. */
export function downloadFile(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  // Browsers read the blob after the click. Releasing it early makes a slow one drop the download.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Downloads a PDF named after the document's `label`, without characters file names cannot hold. */
export function downloadPdf(pdf: Uint8Array, label: string) {
  downloadFile(`${label.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'document'}.pdf`, pdf.slice(), 'application/pdf')
}
