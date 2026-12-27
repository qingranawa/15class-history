import { defineConfig } from "@playwright/test";

const browserPath = process.env.CHROMIUM_PATH;
const supportedEngines = ["chromium", "firefox", "webkit"] as const;
type Engine = (typeof supportedEngines)[number];

function isSupportedEngine(value: string): value is Engine {
  return supportedEngines.some((engine) => engine === value);
}

const engineList = process.env.REACT_TEST_ENGINES;
const engines =
  engineList === undefined
    ? ["chromium" as const]
    : engineList
        .split(",")
        .map((name) => name.trim())
        .map((name) => {
          if (!isSupportedEngine(name))
            throw new Error(
              `Unsupported REACT_TEST_ENGINES value: ${name || "(empty)"}`,
            );
          return name;
        });
if (new Set(engines).size !== engines.length)
  throw new Error("REACT_TEST_ENGINES must not repeat browser engines");

const launchOptions = (engine: Engine) =>
  engine === "chromium" && browserPath
    ? { executablePath: browserPath, args: ["--no-sandbox"] }
    : {};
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
  ...(engineList === undefined
    ? {}
    : {
        projects: engines.map((engine) => ({
          name: engine,
          use: { browserName: engine, launchOptions: launchOptions(engine) },
        })),
      }),
  use: {
    baseURL,
    browserName: "chromium",
    headless: true,
    launchOptions: engineList === undefined ? launchOptions("chromium") : {},
    // Only the test-managed fixture servers may receive extra screenshot
    // diagnostics. An explicitly supplied URL can point outside that boundary.
    screenshot: externalBaseURL === undefined ? "only-on-failure" : "off",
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
