import { expect, it } from "vitest";
import { mayBePath, shellBlock, shellCommand, splitPaths } from "./filePaths";

const paths = (text: string) => splitPaths(text).flatMap(({ text, path }) => (path ? [text] : []));

it("finds file names in running text", () => {
  expect(paths("src-tauri/icons/32x32.png bu tarz, ayrıca (src/App.tsx:12).")).toEqual([
    "src-tauri/icons/32x32.png",
    "src/App.tsx:12",
  ]);
  expect(paths("README.md ve ~/notlar/iş.txt, /etc/hosts.")).toEqual([
    "README.md",
    "~/notlar/iş.txt",
    "/etc/hosts",
  ]);
  expect(paths("Sürüm 2.13 çıktı. Tamam...")).toEqual([]);
});

it("keeps all of the text", () => {
  const text = "a src/b.ts. c";
  expect(splitPaths(text).map((piece) => piece.text).join("")).toBe(text);
});

it("tells names from other code", () => {
  for (const name of ["src/a.ts", "a.ts", "/w/Yeni klasör/b.png", "a.rs:10:2"]) {
    expect(mayBePath(name)).toBe(true);
  }
  for (const code of ["https://a.b/c", "npm test", "a | b/c", "--x=/y", "foo()"]) {
    expect(mayBePath(code)).toBe(false);
  }
});

it("takes the command after the exclamation mark", () => {
  expect(shellCommand("! gcloud auth login")).toBe("gcloud auth login");
  expect(shellCommand("! cd a\n! ls\n")).toBe("cd a\nls");
  expect(shellCommand("ls")).toBeNull();
  expect(shellCommand("! ls\npwd")).toBeNull();
  expect(shellCommand("!important")).toBeNull();
  expect(shellCommand("![resim](a.png)")).toBeNull();
  expect(shellCommand("! ls\u202e")).toBeNull();
  expect(shellCommand("! ls\r rm")).toBeNull();
});

it("knows commands without a language by their program", () => {
  for (const text of [
    "git push origin v0.1.4",
    "# önce\ncd a\n\nCI=1 pnpm test",
    "docker run \\\n  -it a",
    "ssh admin@example.com cat a.txt",
    "docker compose exec -T web node a.js",
  ]) {
    expect(shellBlock("", text)).toBe(text);
  }
  for (const text of [
    "",
    "# başlık",
    "git: 'pus' is not a git command",
    "git status\nOn branch main",
    "find the file first",
    "src/a.ts",
    "const a = 1",
    "git push\u202e",
  ]) {
    expect(shellBlock("", text), text).toBeNull();
  }
  expect(shellBlock("text", "git push")).toBeNull();
});

it("offers to run shell code only", () => {
  expect(shellBlock("bash", "cd a\nls -la\n")).toBe("cd a\nls -la");
  expect(shellBlock("console", "$ ls\na.txt\n$ pwd")).toBe("ls\npwd");
  expect(shellBlock("console", "$ docker run \\\n  -it a\nok")).toBe("docker run \\\n  -it a");
  expect(shellBlock("console", "$ cat <<EOF\na\nEOF")).toBeNull();
  expect(shellBlock("js", "alert(1)")).toBeNull();
  expect(shellBlock("", "! ls")).toBe("ls");
  expect(shellBlock("sh", "ls\u202e")).toBeNull();
});
