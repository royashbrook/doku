import boards from "./lib/boards.json";
import {
  CHANGED,
  SAVE_KEY,
  UNDO_KEY,
  parseSave,
  replaceSave,
  savedCount,
} from "./lib/storage.ts";

const sizes = boards.map((b) => b.size);
const count = (raw: string) => parseSave(raw, sizes).completed.length;
const button = (id: string) =>
  document.querySelector<HTMLButtonElement>("#" + id)!;
const make = button("make"),
  load = button("load"),
  undo = button("undo"),
  share = button("share");
const pick = document.querySelector<HTMLInputElement>("#pick")!;
const code = document.querySelector<HTMLTextAreaElement>("#code")!;
const download = document.querySelector<HTMLAnchorElement>("#download")!;
const review = document.getElementById("review")!,
  actions = document.getElementById("actions")!;
const say = (text: string) => {
  document.getElementById("notice")!.textContent = text;
};
let pending: { before: string | null; after: string } | undefined;
let file: File | undefined;

function reset(message = "") {
  pending = undefined;
  file = undefined;
  if (download.href) URL.revokeObjectURL(download.href);
  download.removeAttribute("href");
  review.hidden = document.getElementById("ready")!.hidden = true;
  actions.hidden = false;
  say(message);
  try {
    make.disabled = localStorage.getItem(SAVE_KEY) === null;
    undo.hidden = localStorage.getItem(UNDO_KEY) === null;
  } catch {
    say("Storage is unavailable here.");
  }
}
window.addEventListener("pageshow", () => reset());
window.addEventListener("storage", (event) => {
  if (!pending && [SAVE_KEY, UNDO_KEY, null].includes(event.key))
    reset("Progress changed. Prepare a fresh copy.");
});

make.onclick = () => {
  reset();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw === null) return say("Nothing saved yet.");
    const completed = count(raw);
    const created = new Date().toISOString();
    const data = JSON.stringify({
      format: "game-shelf",
      version: 1,
      created,
      saves: { doku: { [SAVE_KEY]: raw } },
    });
    file = new File(
      [data],
      "games-doku-" + created.slice(0, 19).replaceAll(":", "-") + ".txt",
      { type: "text/plain" },
    );
    download.href = URL.createObjectURL(file);
    download.download = file.name;
    document.getElementById("ready")!.hidden = false;
    share.hidden = !navigator.canShare?.({ files: [file] });
    say("Ready to save: Doku, " + completed + " completed puzzles.");
  } catch {
    reset("Could not prepare a Doku backup. No saves changed.");
  }
};
share.onclick = async () => {
  if (!file) return;
  try {
    await navigator.share({ files: [file] });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError"))
      say("Try Download file instead.");
  }
};

// A combined shelf file may contain other games. Only read the one known slot.
function extract(text: string): string {
  if (/^https?:\/\//i.test(text)) {
    const hash = new URL(text).hash.slice(1);
    text = hash.startsWith("save=")
      ? new URLSearchParams(hash).get("save")!
      : hash;
  }
  const data = JSON.parse(text);
  if (!("format" in data || "saves" in data)) return text;
  const slots = data.saves?.doku;
  if (
    data.format !== "game-shelf" ||
    data.version !== 1 ||
    Object.keys(data).some(
      (k) => !["format", "version", "created", "saves"].includes(k),
    ) ||
    !slots ||
    Object.keys(slots).length !== 1 ||
    typeof slots[SAVE_KEY] !== "string"
  )
    throw new Error("Invalid Doku backup.");
  return slots[SAVE_KEY];
}

function preview(after: string, label: string) {
  const incoming = count(after);
  const before = localStorage.getItem(SAVE_KEY);
  const here = savedCount(before, sizes);
  const rows = [
    here === "unreadable"
      ? "Here: unreadable"
      : "Here: " + here + " completed puzzles",
    label + ": " + incoming + " completed puzzles",
  ].map((text) => {
    const li = document.createElement("li");
    li.textContent = text;
    return li;
  });
  review.querySelector("ul")!.replaceChildren(...rows);
  pending = { before, after };
  actions.hidden = true;
  review.hidden = false;
  button("cancel").focus();
}
async function inspect(input: Blob) {
  reset();
  if (input.size > 16 * 1024 * 1024) return say("Choose a file up to 16 MB.");
  actions.inert = true;
  try {
    preview(extract((await input.text()).trim()), "Backup");
  } catch {
    reset("Could not read a Doku save. Nothing changed.");
  } finally {
    actions.inert = false;
  }
}
load.onclick = () => {
  pick.value = "";
  pick.click();
};
pick.onchange = () => {
  if (pick.files?.length === 1) void inspect(pick.files[0]);
};
button("read").onclick = () => inspect(new Blob([code.value]));
undo.onclick = () => {
  reset();
  try {
    const raw = localStorage.getItem(UNDO_KEY);
    if (raw === null) return say("No undo copy here.");
    preview(raw, "Undo copy");
  } catch {
    reset("Cannot read this undo copy. Nothing changed.");
  }
};
button("cancel").onclick = () => reset();
button("confirm").onclick = () => {
  if (!pending) return;
  try {
    replaceSave(pending.after, pending.before, sizes);
    code.value = "";
    reset("Restored. Return to Doku to play.");
  } catch (error) {
    reset(
      error instanceof Error && error.message === CHANGED
        ? "Progress changed. Check the backup again before restoring."
        : "Could not save the backup and undo copy. Check free space.",
    );
  }
};
