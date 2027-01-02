
const express = require("express");
const cors = require("cors");
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

const DOWNLOAD_DIR = path.join(__dirname, "downloads");

fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

app.use(cors());
app.use(express.json({ limit: "1mb" }));

const BASE_URL = process.env.PUBLIC_BASE_URL;

// Instagram only
const ALLOWED_HOSTS = [
  "instagram.com"
];

// Validate Instagram URLs
function validateLink(link) {
  try {
    if (typeof link !== "string") return false;

    const url = new URL(link);

    if (url.protocol !== "https:") return false;
    if (url.username || url.password) return false;
    if (url.port) return false;

    const hostname = url.hostname.toLowerCase();

    return ALLOWED_HOSTS.some(host =>
      hostname === host ||
      hostname.endsWith("." + host)
    );

  } catch (error) {
    return false;
  }
}

// Home route
app.get("/", (req, res) => {
  res.send("QUBIX Backend is Running!");
});

// Health check
app.get("/health", (req, res) => {
  res.json({
    success: true,
    status: "online",
    app: "QUBIX"
  });
});

// Check Instagram link
app.post("/api/check", (req, res) => {

  const link = req.body?.link;

  if (!link || !validateLink(link)) {
    return res.status(400).json({
      success: false,
      message: "Invalid Instagram link"
    });
  }

  res.json({
    success: true,
    platform: "Instagram",
    message: "Instagram link recognized"
  });
});

// Download Instagram video
app.post("/api/download", (req, res) => {

  const link = req.body?.link;

  if (!link || !validateLink(link)) {
    return res.status(400).json({
      success: false,
      message: "Invalid Instagram video link"
    });
  }

  if (!BASE_URL) {
    return res.status(500).json({
      success: false,
      message: "Backend URL is not configured"
    });
  }

  const id = crypto.randomUUID();

  const output = path.join(
    DOWNLOAD_DIR,
    id + ".%(ext)s"
  );

  const startedAt = Date.now();

  console.log("QUBIX download request received");
  console.log("Processing Instagram video...");

  execFile(
    "python3",
    [
      "-m",
      "yt_dlp",

      "--no-playlist",
      "--no-warnings",
      "--quiet",

      "--socket-timeout",
      "15",

      "--retries",
      "2",

      "--fragment-retries",
      "2",

      "--concurrent-fragments",
      "4",

      "--max-filesize",
      "500M",

      "--format",
      "best[ext=mp4]/best",

      "--output",
      output,

      "--print",
      "after_move:filepath",

      link
    ],
    {
      timeout: 180000,
      maxBuffer: 1024 * 1024
    },

    (error, stdout, stderr) => {

      const processingTime =
        ((Date.now() - startedAt) / 1000).toFixed(2);

      console.log(
        "QUBIX processing time:",
        processingTime,
        "seconds"
      );

      if (error) {

        console.error(
          "QUBIX yt-dlp error:",
          stderr || error.message
        );

        return res.status(422).json({
          success: false,
          message: "Video unavailable or unsupported"
        });
      }

      const file = stdout.trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .pop();

      if (
        !file ||
        !fs.existsSync(file) ||
        !file.startsWith(DOWNLOAD_DIR + path.sep)
      ) {
        return res.status(404).json({
          success: false,
          message: "Video file not found"
        });
      }

      const filename = path.basename(file);

      console.log(
        "QUBIX video ready:",
        filename
      );

      return res.json({
        success: true,

        downloadUrl:
          BASE_URL.replace(/\/$/, "") +
          "/files/" +
          encodeURIComponent(filename),

        fileName: "QUBIX_" + filename,

        mimeType: "video/mp4",

        processingTime: processingTime + " seconds"
      });
    }
  );
});

// Serve downloaded videos
app.get("/files/:filename", (req, res) => {

  const filename = req.params.filename;

  if (!/^[a-f0-9-]+\.[a-zA-Z0-9]+$/i.test(filename)) {
    return res.status(400).send("Invalid filename");
  }

  const file = path.join(
    DOWNLOAD_DIR,
    filename
  );

  if (!fs.existsSync(file)) {
    return res.status(404).send("File not found");
  }

  res.download(
    file,
    "QUBIX_" + filename
  );
});

// Start server
app.listen(PORT, "0.0.0.0", () => {

  console.log(
    "QUBIX server running on port " + PORT
  );

});
