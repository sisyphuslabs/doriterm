/** The device language also determines the native picker's labels. */
export function attachmentLabels(language = navigator.language) {
  return /^ko\b/i.test(language)
    ? {
        add: "사진 또는 파일 추가",
        remove: (name: string) => `${name} 삭제`,
        retry: "다시 시도",
        preparing: "준비 중",
        uploading: "업로드 중",
        waiting: "업로드 후 전송",
        attached: "첨부됨",
        unreadable: "사진을 읽을 수 없습니다. JPEG 또는 PNG 파일을 선택하세요.",
        unavailable: "터미널에 연결할 수 없습니다.",
        cleanupFailed: "호스트에서 첨부 파일을 삭제하지 못했습니다. 터미널을 종료하면 삭제됩니다.",
        failed: "업로드 실패",
        size: (limit: number) => `파일당 최대 ${limit} MB까지 업로드할 수 있습니다.`,
      }
    : {
        add: "Add photo or file",
        remove: (name: string) => `Remove ${name}`,
        retry: "Try again",
        preparing: "Preparing",
        uploading: "Uploading",
        waiting: "Sending after upload",
        attached: "Attached",
        unreadable: "Can’t read this photo. Choose a JPEG or PNG.",
        unavailable: "Terminal unavailable",
        cleanupFailed: "Couldn’t delete the attachment on the host. It will be removed when the terminal ends.",
        failed: "Upload failed",
        size: (limit: number) => `File too large. Choose a file up to ${limit} MB.`,
      };
}
