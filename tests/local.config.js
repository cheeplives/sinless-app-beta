const base = require("./playwright.config.js");
module.exports = { ...base,
  projects: base.projects.filter(p => p.name === "chromium").map(p => ({ ...p,
    use: { ...p.use, launchOptions: { executablePath: "/opt/pw-browsers/chromium" } } })) };
