// Commas, CRLF and embedded line breaks inside a quoted field are all
// preserved. Stop early on unbounded rows rather than splitting the file.
export function csvRecords(text: string, maxColumns: number, maxRows: number) {
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false,
    afterQuote = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === undefined) throw Error("A quoted field has no closing quote.");
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else field += ch;
    } else if (ch === "," || ch === "\n" || ch === "\r" || ch === undefined) {
      if (row.length >= maxColumns)
        throw Error("Too many CSV fields. Put quotes around text containing commas.");
      row.push(field);
      field = "";
      afterQuote = false;
      if (ch !== ",") {
        if (row.length > 1 || row[0].trim()) rows.push(row);
        if (rows.length > maxRows + 1) throw Error("Use up to " + maxRows + " data rows.");
        row = [];
        if (ch === "\r" && text[i + 1] === "\n") i++;
      }
    } else if (ch === '"' && !field && !afterQuote) quoted = true;
    else if (afterQuote || ch === '"')
      throw Error("Check the quotation marks near record " + (rows.length + 1) + ".");
    else field += ch;
    if (field.length > 60000) throw Error("A CSV field is too long.");
  }
  return rows;
}
