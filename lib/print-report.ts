// Saving a report as PDF: the browser's print dialog, where "Save as PDF" is one of the printers.
// The page's print styles normally print desk receipts only (80 mm paper); while this dialog is
// open they print the report instead, on A4, without the portal's menus (app/globals.css).

export function printReport(): void {
  const root = document.documentElement;
  root.classList.add("print-report");
  const done = () => {
    root.classList.remove("print-report");
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
}
