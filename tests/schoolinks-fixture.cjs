"use strict";

// Minimal two-column Detailed Report with synthetic records and no student data.
module.exports = function detailedReport(date, pendingStatus = "Pending School Staff Approval") {
  const escape = text => text.replace(/[()\\]/g, "\\$&");
  const draw = (x, y, text) => `BT /F1 10 Tf 1 0 0 1 ${x} ${y} Tm (${escape(text)}) Tj ET\n`;
  const block = (y, name, time, status) =>
    [
      [70, y, "Entry Name"],
      [310, y, "Supervisor"],
      [70, y - 14, name],
      [310, y - 14, "supervisor@example.org"],
      [70, y - 28, "Date"],
      [310, y - 28, "Time spent"],
      [70, y - 42, date],
      [310, y - 42, time],
      [70, y - 56, "Experience Type"],
      [310, y - 56, "Status"],
      [70, y - 70, "Club service"],
      [310, y - 70, status],
    ]
      .map(args => draw(...args))
      .join("");
  const contents = [
    draw(180, 775, "Experience Tracking Details") +
      draw(220, 750, "powered by SchooLinks") +
      block(650, "Sort new books", "2:20 (2.33)", "Approved") +
      block(530, "Help with returns", "1:30 (1.50)", pendingStatus),
    block(740, "Discarded entry", "4:00 (4.00)", "Rejected"),
  ];
  const stream = text => `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}endstream`;
  const page = index =>
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents ${index} 0 R >>`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    page(6),
    page(7),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...contents.map(stream),
  ];
  let output = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const offset = Buffer.byteLength(output);
    output += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const start = Buffer.byteLength(output);
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) output += `${String(offset).padStart(10, "0")} 00000 n \n`;
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(output);
};
