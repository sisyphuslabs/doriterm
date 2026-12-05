ObjC.import("AppKit");
function run() {
  const b = $.NSPasteboard.generalPasteboard;
  let last = -1;
  for (;;) {
    const cc = b.changeCount;
    if (cc !== last) {
      const t = b.types;
      const parts = [];
      for (let i = 0; i < (t.isNil() ? 0 : t.count); i++) parts.push(t.objectAtIndex(i).js);
      const line = new Date().toISOString() + " WATCH cc=" + cc + " types=[" + parts.join(",") + "]";
      $.NSFileHandle.fileHandleWithStandardOutput.writeData($(line + "\n").dataUsingEncoding($.NSUTF8StringEncoding));
      last = cc;
    }
    delay(0.2);
  }
}
