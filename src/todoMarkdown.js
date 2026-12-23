// Parsing and serializing todo.md.
//
// Only task lines (`- [ ] ...`) under the Inbox / Todo / Done headings are managed by the app.
// Everything else in the file (unknown sections, notes, indented sub-items, extra comments)
// is preserved when the file is written back.

export const SECTION_ORDER = ["Inbox", "Todo", "Done"];
export const ACTIVE_SECTIONS = ["Todo", "Inbox"];
const TODO_SECTION_DEFINITIONS = [
  { key: "Inbox", headings: ["Inbox", "收件箱"] },
  { key: "Todo", headings: ["Todo", "待办"] },
  { key: "Done", headings: ["Done", "完成", "已完成"] }
];
const TODO_SECTION_TITLES = {
  en: { Inbox: "Inbox", Todo: "Todo", Done: "Done", documentTitle: "Todo" },
  zh: { Inbox: "收件箱", Todo: "待办", Done: "完成", documentTitle: "待办" }
};
const LEGACY_SECTION_MAP = {
  Today: "Todo",
  Future: "Todo",
  Waiting: "Todo",
  Later: "Todo"
};
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const INLINE_DATE_PATTERN = /(?:^|\s)@(\d{4}-\d{2}-\d{2})\s*$/;
const HEADING_PATTERN = /^##\s+(.+?)\s*$/;
const TASK_PATTERN = /^-\s+\[([ xX])\]\s+(.+?)\s*$/;
const CHILD_LINE_PATTERN = /^\s+\S/;

export function getLocalDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function normalizeSection(section) {
  if (LEGACY_SECTION_MAP[section]) {
    return LEGACY_SECTION_MAP[section];
  }

  return TODO_SECTION_DEFINITIONS.find(definition => definition.headings.includes(section))?.key || null;
}

function getTodoHeadingLanguage(heading) {
  if (TODO_SECTION_DEFINITIONS.some(definition => definition.headings[0] === heading)) {
    return "en";
  }

  if (TODO_SECTION_DEFINITIONS.some(definition => definition.headings.slice(1).includes(heading))) {
    return "zh";
  }

  return null;
}

export function detectTodoLanguage(markdown) {
  const scores = { en: 0, zh: 0 };

  for (const line of markdown.split(/\r?\n/)) {
    const title = line.match(/^#\s+(.+?)\s*$/);
    if (title && title[1].trim() === TODO_SECTION_TITLES.zh.documentTitle) {
      scores.zh += 1;
    }

    const heading = line.match(HEADING_PATTERN);
    if (!heading) {
      continue;
    }

    const language = getTodoHeadingLanguage(heading[1].trim());
    if (language) {
      scores[language] += 1;
    }
  }

  return scores.zh > scores.en ? "zh" : "en";
}

export function emptySections() {
  return SECTION_ORDER.reduce((acc, section) => {
    acc[section] = [];
    return acc;
  }, {});
}

function parseTaskMetadata(rawText) {
  const metadata = { comments: [] };
  for (const match of rawText.matchAll(/<!--\s*([\s\S]*?)\s*-->/g)) {
    const body = match[1];
    const sourceSection = body.match(/from:([^\s]+)/);
    const dueDate = body.match(/\bdue:(\d{4}-\d{2}-\d{2})\b/);

    if (sourceSection) {
      metadata.sourceSection = normalizeSection(sourceSection[1]);
    }
    if (dueDate && DATE_PATTERN.test(dueDate[1])) {
      metadata.dueDate = dueDate[1];
    }

    const rest = body
      .replace(/from:[^\s]+/g, "")
      .replace(/\bdue:\d{4}-\d{2}-\d{2}\b/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (rest) {
      metadata.comments.push(rest);
    }
  }

  return metadata;
}

function stripMetadata(rawText) {
  return rawText.replace(/\s*<!--[\s\S]*?-->/g, "").trim();
}

export function parseTaskContent(rawText) {
  const metadata = parseTaskMetadata(rawText);
  let text = stripMetadata(rawText);
  let dueDate = metadata.dueDate;
  const inlineDate = text.match(INLINE_DATE_PATTERN);

  if (inlineDate && DATE_PATTERN.test(inlineDate[1])) {
    dueDate = inlineDate[1];
    text = text.replace(INLINE_DATE_PATTERN, "").trim();
  }

  return {
    dueDate,
    sourceSection: metadata.sourceSection,
    comments: metadata.comments,
    text
  };
}

// Walks the lines of one managed section (without its heading) and classifies each line:
// a task line, an indented line belonging to the preceding task, or any other line.
// parseTodo and serializeTodo both use this, so they always agree on which lines belong to a task.
function walkSectionLines(lines, { onTask, onChild, onOther }) {
  let inTask = false;

  for (const line of lines) {
    const task = line.match(TASK_PATTERN);
    if (task) {
      inTask = true;
      onTask(task, line);
      continue;
    }

    if (inTask && CHILD_LINE_PATTERN.test(line)) {
      onChild(line);
      continue;
    }

    inTask = false;
    onOther(line);
  }
}

function splitSegments(markdown) {
  const lines = markdown.split(/\r?\n/);
  const preamble = [];
  const segments = [];
  let current = null;

  for (const line of lines) {
    const heading = line.match(HEADING_PATTERN);
    if (heading) {
      const name = heading[1].trim();
      current = { name, key: normalizeSection(name), heading: line, lines: [] };
      segments.push(current);
      continue;
    }

    (current ? current.lines : preamble).push(line);
  }

  return { preamble, segments };
}

function trimBlankLines(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) {
    start += 1;
  }
  while (end > start && !lines[end - 1].trim()) {
    end -= 1;
  }
  return lines.slice(start, end);
}

export function sortActiveTasks(tasks) {
  return [...tasks].sort((a, b) => {
    if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
      return a.dueDate.localeCompare(b.dueDate);
    }

    if (a.dueDate && !b.dueDate) {
      return -1;
    }

    if (!a.dueDate && b.dueDate) {
      return 1;
    }

    return 0;
  });
}

export function normalizeSections(sections) {
  const activeTasks = [
    ...(sections.Todo || []),
    ...(sections.Inbox || [])
  ];

  return {
    ...sections,
    Todo: sortActiveTasks(activeTasks.filter(task => task.dueDate).map(task => ({
      ...task,
      sourceSection: "Todo"
    }))),
    Inbox: activeTasks.filter(task => !task.dueDate).map(task => ({
      ...task,
      sourceSection: "Inbox"
    })),
    Done: sections.Done || []
  };
}

export function createTask({ text, dueDate, sourceSection, checked = false, comments = [], children = [] }) {
  return {
    id: crypto.randomUUID(),
    checked,
    dueDate,
    sourceSection,
    text,
    comments,
    children
  };
}

export function parseTodo(markdown) {
  const sections = emptySections();
  const { segments } = splitSegments(markdown);

  for (const segment of segments) {
    if (!segment.key) {
      continue;
    }

    let lastTask = null;
    walkSectionLines(segment.lines, {
      onTask: task => {
        const parsed = parseTaskContent(task[2]);
        const dueDate = parsed.dueDate || (segment.name === "Today" ? getLocalDateString() : undefined);
        const targetSection = segment.key === "Done"
          ? "Done"
          : dueDate ? "Todo" : "Inbox";
        const sourceSection = segment.key === "Done"
          ? normalizeSection(parsed.sourceSection) || (dueDate ? "Todo" : "Inbox")
          : targetSection;

        lastTask = createTask({
          checked: task[1].toLowerCase() === "x",
          dueDate,
          sourceSection,
          text: parsed.text,
          comments: parsed.comments
        });
        sections[targetSection].push(lastTask);
      },
      onChild: line => {
        lastTask.children.push(line);
      },
      onOther: () => {
        lastTask = null;
      }
    });
  }

  return normalizeSections(sections);
}

function serializeTask(task, section) {
  const checked = section === "Done" || task.checked ? "x" : " ";
  const metadata = [];
  if (section === "Done") {
    metadata.push(`from:${normalizeSection(task.sourceSection) || (task.dueDate ? "Todo" : "Inbox")}`);
  }
  metadata.push(...(task.comments || []));

  const inlineDate = task.dueDate && DATE_PATTERN.test(task.dueDate) ? ` @${task.dueDate}` : "";
  const comment = metadata.length > 0 ? ` <!-- ${metadata.join(" ")} -->` : "";
  return [`- [${checked}] ${task.text}${inlineDate}${comment}`, ...(task.children || [])];
}

// Writes the app's sections back into baseMarkdown (the file content the sections came from).
// The three managed sections are written together where the first of them appeared;
// every other part of the file is kept as it was.
export function serializeTodo(sections, { baseMarkdown = "", language } = {}) {
  const titles = TODO_SECTION_TITLES[language || detectTodoLanguage(baseMarkdown)] || TODO_SECTION_TITLES.en;
  const { preamble, segments } = splitSegments(baseMarkdown);

  const extrasBySection = emptySections();
  for (const segment of segments) {
    if (!segment.key) {
      continue;
    }

    const otherLines = [];
    walkSectionLines(segment.lines, {
      onTask: () => {},
      onChild: () => {},
      onOther: line => otherLines.push(line)
    });

    const extras = trimBlankLines(otherLines);
    if (extras.length > 0) {
      const target = extrasBySection[segment.key];
      if (target.length > 0) {
        target.push("");
      }
      target.push(...extras);
    }
  }

  const lines = [];
  const preambleLines = trimBlankLines(preamble);
  lines.push(...(preambleLines.length > 0 ? preambleLines : [`# ${titles.documentTitle}`]));

  let managedWritten = false;
  const writeManagedSections = () => {
    SECTION_ORDER.forEach(section => {
      lines.push("", `## ${titles[section]}`);
      (sections[section] || []).forEach(task => {
        lines.push(...serializeTask(task, section));
      });
      if (extrasBySection[section].length > 0) {
        lines.push("", ...extrasBySection[section]);
      }
    });
    managedWritten = true;
  };

  for (const segment of segments) {
    if (segment.key) {
      if (!managedWritten) {
        writeManagedSections();
      }
      continue;
    }

    lines.push("", segment.heading, ...trimBlankLines(segment.lines));
  }

  if (!managedWritten) {
    writeManagedSections();
  }

  return `${lines.join("\n")}\n`;
}

// After re-reading the file, give tasks that did not change the same ids they had before,
// so React keeps their components (and any text being edited) instead of rebuilding them.
export function reconcileTaskIds(previousSections, nextSections) {
  const taskKey = (section, task) => `${section}\u0000${task.text}\u0000${task.dueDate || ""}`;
  const availableIds = new Map();

  for (const section of SECTION_ORDER) {
    for (const task of previousSections?.[section] || []) {
      const key = taskKey(section, task);
      if (!availableIds.has(key)) {
        availableIds.set(key, []);
      }
      availableIds.get(key).push(task.id);
    }
  }

  const reconciled = { ...nextSections };
  for (const section of SECTION_ORDER) {
    reconciled[section] = (nextSections[section] || []).map(task => {
      const previousId = availableIds.get(taskKey(section, task))?.shift();
      return previousId ? { ...task, id: previousId } : task;
    });
  }

  return reconciled;
}
