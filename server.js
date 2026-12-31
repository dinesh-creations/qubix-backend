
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

const ALLOWED_HOSTS = [
  "youtube.com",
  "youtu.be",
  "instagram.com",
  "facebook.com",
  "fb.watch",
  "tiktok.com",
  "x.com",
  "twitter.com",
  "reddit.com",
  "pinterest.com"
];

// Validate supported URLs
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

// Check video link
app.post("/api/check", (req, res) => {
  const link = req.body?.link;

  if (!link || !validateLink(link)) {
    return res.status(400).json({
      success: false,
      message: "Invalid or unsupported link"
    });
  }

  const host = new URL(link).hostname;

  res.json({
    success: true,
    platform: host,
    message: "Platform recognized"
  });
});

// Download video
app.post("/api/download", (req, res) => {
  const link = req.body?.link;

  if (!link || !validateLink(link)) {
    return res.status(400).json({
      success: false,
      message: "Invalid video link"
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

  console.log("QUBIX download request received");

  execFile(
    "python3",
    [
      "-m",
      "yt_dlp",
      "--no-playlist",
      "--no-warnings",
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

      const file = stdout.trim().split(/\r?\n/).pop();

      if (!file || !fs.existsSync(file)) {
        return res.status(404).json({
          success: false,
          message: "Video file not found"
        });
      }

      const filename = path.basename(file);

      res.json({
        success: true,
        downloadUrl:
          BASE_URL.replace(/\/$/, "") +
          "/files/" +
          encodeURIComponent(filename),
        fileName: "QUBIX_" + filename,
        mimeType: "video/mp4"
      });
    }
  );
});

// Serve downloaded files
app.get("/files/:filename", (req, res) => {
  const filename = req.params.filename;

  if (!/^[a-f0-9-]+\.[a-zA-Z0-9]+$/i.test(filename)) {
    return res.status(400).send("Invalid filename");
  }

  const file = path.join(DOWNLOAD_DIR, filename);

  if (!fs.existsSync(file)) {
    return res.status(404).send("File not found");
  }

  res.download(file);
});

// Render port binding
app.listen(PORT, "0.0.0.0", () => {
  console.log(
    "QUBIX server running on port " + PORT
  );
});
