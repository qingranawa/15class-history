import { defineConfig } from "@playwright/test";

const browserPath = process.env.CHROMIUM_PATH;
const devServer = process.env.REACT_TEST_DEV_SERVER === "1";
const previewPort = devServer ? 4174 : 4173;
const externalBaseURL = process.env.REACT_TEST_BASE_URL;
const baseURL = externalBaseURL ?? `http://127.0.0.1:${previewPort}`;

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  // CI containers can expose host CPU counts larger than their CPU quota.
  workers: process.env.CI ? 2 : undefined,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL,
    browserName: "chromium",
    headless: true,
    launchOptions: browserPath
      ? { executablePath: browserPath, args: ["--no-sandbox"] }
      : {},
    trace: "retain-on-failure",
  },
  webServer: externalBaseURL
    ? undefined
    : [
        {
          command: devServer
            ? `npm run dev -- --port ${previewPort}`
            : `npm run preview -- --port ${previewPort}`,
          url: baseURL,
          reuseExistingServer:
            process.env.REACT_TEST_REUSE_PREVIEW === "1" || !process.env.CI,
          timeout: 30_000,
        },
        ...(!devServer
          ? [
              {
                command: "npm run dev -- --port 4174",
                url: "http://127.0.0.1:4174",
                reuseExistingServer: !process.env.CI,
                timeout: 30_000,
              },
            ]
          : []),
      ],
});
