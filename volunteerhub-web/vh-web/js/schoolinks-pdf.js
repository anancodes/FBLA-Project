"use strict";

const SchoolinksPDF = (() => {
  const rules = typeof module === "undefined" ? InputRules : require("./input-rules");
  const maxBytes = 512 * 1024,
    maxPages = 20,
    maxEntries = 100;
  class ReportError extends Error {}
  const firstError = "Choose the original SchooLinks Experience Tracking Detailed Report PDF.";
  const byY = (a, b) => b.y - a.y || a.x - b.x;
  const normalize = value => value.replace(/\s+/g, " ").trim();

  function textLines(items) {
    const lines = [];
    for (const item of [...items].sort(byY)) {
      let line = lines.at(-1);
      if (!line || Math.abs(item.y - line.y) > 2) {
        line = { y: item.y, items: [] };
        lines.push(line);
      }
      line.items.push(item);
    }
    return lines
      .map(({ items }) =>
        items
          .sort((a, b) => a.x - b.x)
          .map(item => item.text)
          .join(" ")
      )
      .join(" ");
  }

  function extractEntry(items, start) {
    const rightStart = items.find(item => item.text === "Supervisor" && Math.abs(item.y - start.y) <= 3);
    if (!rightStart) throw new ReportError(firstError);
    const left = items.filter(item => item.x < rightStart.x - 8);
    const right = items.filter(item => item.x >= rightStart.x - 8);
    const labels = ["Entry Name", "Date", "Experience Type"].map(label =>
      left.find(item => item.text === label)
    );
    const meta = ["Supervisor", "Time spent", "Status"].map(label => right.find(item => item.text === label));
    if ([...labels, ...meta].some(item => !item)) throw new ReportError(firstError);
    const read = (column, above, below) =>
      normalize(textLines(column.filter(item => item.y < above.y - 2 && (!below || item.y > below.y + 2))));
    const activity = read(left, labels[0], labels[1]);
    const date = read(left, labels[1], labels[2]);
    const experience = read(left, labels[2]);
    const supervisor = read(right, meta[0], meta[1]);
    const displayedTime = read(right, meta[1], meta[2]);
    const schoolStatus = read(right, meta[2]);
    const duration = /^(\d{1,2}):([0-5]\d)(?:\s*\((\d{1,2}(?:\.\d{1,2})?)\))?$/.exec(displayedTime);
    const time = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date + "T00:00:00Z") : NaN;
    const hours = duration ? Math.round((Number(duration[1]) + Number(duration[2]) / 60) * 100) / 100 : 0;
    if (
      !activity ||
      activity.length > 160 ||
      experience.length > 160 ||
      !Number.isFinite(time) ||
      new Date(time).toISOString().slice(0, 10) !== date ||
      hours <= 0 ||
      hours > 24 ||
      (duration?.[3] && Math.abs(hours - Number(duration[3])) > 0.02)
    ) {
      throw new ReportError(
        "An entry has an unreadable name, date, or duration. Download a fresh Detailed Report."
      );
    }
    const status = schoolStatus.toLowerCase();
    const decision =
      status === "approved"
        ? "approved"
        : ["pending school staff approval", "school staff approval"].includes(status)
          ? "pending"
          : "skip";
    const contact =
      supervisor.length <= rules.emailLimit && rules.email.test(supervisor) ? supervisor.toLowerCase() : "";
    return {
      date,
      hours,
      place: activity,
      activity,
      experience,
      supervisor: contact ? "" : supervisor.slice(0, 80),
      contact,
      schoolStatus: schoolStatus.slice(0, 80),
      decision,
    };
  }

  async function read(pdfjs, bytes) {
    if (bytes.length > maxBytes) throw new ReportError("Choose a Detailed Report PDF of 512 KB or less.");
    if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") throw new ReportError(firstError);
    const task = pdfjs.getDocument({
      data: bytes,
      stopAtErrors: true,
      useWasm: false,
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      disableWorkerRendering: true,
    });
    task.onPassword = () => {
      void task.destroy();
    };
    try {
      const doc = await task.promise;
      if (doc.numPages > maxPages) throw new ReportError("Choose a report with no more than 20 pages.");
      const entries = [];
      const occurrences = new Map();
      for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
        const page = await doc.getPage(pageNumber);
        const content = await page.getTextContent();
        const items = content.items
          .filter(item => item.str?.trim())
          .map(item => ({
            text: normalize(item.str),
            x: item.transform[4],
            y: item.transform[5],
          }));
        if (
          pageNumber === 1 &&
          (!items.some(item => item.text === "Experience Tracking Details") ||
            !items.some(item => /^(?:powered by )?schoolinks$/i.test(item.text)))
        ) {
          throw new ReportError(firstError);
        }
        const starts = items.filter(item => item.text === "Entry Name").sort(byY);
        for (let index = 0; index < starts.length; index++) {
          const start = starts[index],
            end = starts[index + 1];
          const block = items.filter(item => item.y <= start.y + 3 && (!end || item.y > end.y + 3));
          const entry = extractEntry(block, start);
          const fingerprint = JSON.stringify([entry.date, entry.hours, entry.activity.toLowerCase()]);
          const occurrence = occurrences.get(fingerprint) || 0;
          occurrences.set(fingerprint, occurrence + 1);
          entries.push({ ...entry, fingerprint, occurrence });
          if (entries.length > maxEntries)
            throw new ReportError("Choose a report with no more than 100 entries.");
        }
        page.cleanup();
      }
      if (!entries.length)
        throw new ReportError("This Detailed Report contains no readable service entries.");
      return entries;
    } catch (error) {
      if (error instanceof ReportError) throw error;
      throw new ReportError(
        "The PDF couldn’t be read. Download an unlocked Detailed Report from SchooLinks."
      );
    } finally {
      await task.destroy();
    }
  }
  return { read, maxBytes, maxEntries };
})();

if (typeof module !== "undefined" && module.exports) module.exports = SchoolinksPDF;
