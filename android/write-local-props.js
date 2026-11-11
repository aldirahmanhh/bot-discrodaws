const fs = require("fs");
const path = require("path");

// local.properties: Gradle butuh path SDK dengan backslash di-escape (\\)
// atau memakai forward slash. Forward slash paling aman.
const sdk = path.join(process.env.LOCALAPPDATA, "Android", "Sdk").replace(/\\/g, "/");

fs.writeFileSync(path.join(__dirname, "local.properties"), `sdk.dir=${sdk}\n`);
console.log("sdk.dir=" + sdk);
