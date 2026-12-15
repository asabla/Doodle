import { existsSync } from "node:fs";

export const executablePath =
  process.env.CHROME_BIN ||
  [
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(existsSync);
