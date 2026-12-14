/**
 * Whether a menu gives focus back as it goes. Base UI asks once the closing animation has ended, and by then the person
 * may have moved on: not while a modal dialog an item opened is up (a session's Rename… or End's question, or the
 * statement that replaces that question when the session ends). A menu still closing when its session ends decides as
 * the question is swapped for the statement, when neither has focus, and hands it over a moment later: by then behind
 * the statement, on whatever is still on the page (#590, #2362). So it asks whether a dialog is up, not whether one has
 * focus. Only a modal one counts: a toast is a dialog too (#2380). Otherwise focus goes back only from the body or from
 * this menu's own popup, open or not (a menu removed while open still is): a terminal or another control chosen
 * meanwhile keeps it (#2521), and so does another menu opened meanwhile (#2547), or its trigger before the keyboard
 * reaches its popup (#3805). Supplying finalFocus opts out of Base UI's default check that focus has moved outside the
 * menu.
 */
export function menuReturnsFocus(own: Element | null): boolean {
  if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]') !== null)
    return false;
  const active = document.activeElement;
  if (active === null || active === document.body) return true;
  const menu = active.closest('[role="menu"]');
  return menu !== null && menu === own;
}
