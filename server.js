
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

const DOWNLOAD_DIR = path.resolve(__dirname, "downloads");
const BASE_URL = process.env.PUBLIC_BASE_URL;

const MAX_CONCURRENT_DOWNLOADS = 2;
const FILE_LIFETIME = 2 * 60 * 60 * 1000;

fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

app.set("trust proxy", 1);

app.use(helmet());

const allowedOrigins = [
  "https://dinesh-creations.github.io",
  "https://hoppscotch.io",
  "https://app.hoppscotch.io"
];

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error("Origin not allowed"));
  },
  methods: ["GET", "POST"],
  allowedHeaders: ["Content-Type"]
}));

app.use(express.json({ limit: "10kb" }));

app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// Rate limiting
const checkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false
});

const downloadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false
});

// Instagram only
const ALLOWED_HOSTS = [
  "instagram.com",
  "www.instagram.com"
];

function validateLink(link) {
  try {
    if (
      typeof link !== "string" ||
      link.length > 2048
    ) return false;

    const url = new URL(link);

    if (url.protocol !== "https:") return false;
    if (url.username || url.password) return false;
    if (url.port) return false;

    if (!ALLOWED_HOSTS.includes(url.hostname.toLowerCase())) {
      return false;
    }

    if (!/^\/(reel|reels|p|tv|stories)\//i.test(url.pathname)) {
      return false;
    }

    return true;
  } catch (error) {
    return false;
  }
}

// Cleanup old files
function cleanupOldFiles() {
  try {
    for (const filename of fs.readdirSync(DOWNLOAD_DIR)) {
      const file = path.join(DOWNLOAD_DIR, filename);

      try {
        const stat = fs.statSync(file);

        if (
          stat.isFile() &&
          Date.now() - stat.mtimeMs > FILE_LIFETIME
        ) {
          fs.unlinkSync(file);
          console.log("Old QUBIX file removed");
        }
      } catch (error) {
        console.error("Cleanup error:", error.message);
      }
    }
  } catch (error) {
    console.error("Cleanup failed:", error.message);
  }
}

cleanupOldFiles();

// Home
app.get("/", (req, res) => {
  res.send("QUBIX Secure Backend is Running!");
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
app.post("/api/check", checkLimiter, (req, res) => {
  const link = req.body?.link;

  if (!validateLink(link)) {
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

let activeDownloads = 0;

// Download Instagram video
app.post("/api/download", downloadLimiter, (req, res) => {
  const link = req.body?.link;

  if (!validateLink(link)) {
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

  if (activeDownloads >= MAX_CONCURRENT_DOWNLOADS) {
    return res.status(429).json({
      success: false,
      message: "QUBIX server is busy. Try again shortly."
    });
  }

  activeDownloads++;
  cleanupOldFiles();

  const id = crypto.randomUUID();
  const output = path.join(DOWNLOAD_DIR, id + ".%(ext)s");
  const startedAt = Date.now();

  console.log("QUBIX download started");

  execFile(
    "python3",
    [
      "-m",
      "yt_dlp",
      "--ignore-config",
      "--no-cache-dir",
      "--no-playlist",
      "--no-warnings",
      "--verbose",
      "--socket-timeout",
      "15",
      "--retries",
      "2",
      "--fragment-retries",
      "2",
      "--concurrent-fragments",
      "4",
      "--max-downloads",
      "1",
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
      activeDownloads--;

      const processingTime =
        ((Date.now() - startedAt) / 1000).toFixed(2);

      console.log("QUBIX processing time:", processingTime);

      if (stderr) {
        console.log("QUBIX yt-dlp details:", stderr);
      }

      if (error) {
        console.error("QUBIX download failed:", error.message);

        return res.status(422).json({
          success: false,
          message: "Video unavailable or unsupported"
        });
      }

      const file = stdout.trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .pop();

      if (!file) {
        return res.status(404).json({
          success: false,
          message: "Video file not found"
        });
      }

      const resolvedFile = path.resolve(file);

      if (
        path.dirname(resolvedFile) !== DOWNLOAD_DIR ||
        !fs.existsSync(resolvedFile) ||
        !fs.statSync(resolvedFile).isFile()
      ) {
        return res.status(404).json({
          success: false,
          message: "Video file not found"
        });
      }

      const filename = path.basename(resolvedFile);

      console.log("QUBIX video ready:", filename);

      return res.json({
        success: true,
        downloadUrl:
          BASE_URL.replace(/\/$/, "") +
          "/files/" +
          encodeURIComponent(filename),
        fileName: "QUBIX_" + filename,
        mimeType: filename.endsWith(".mp4")
          ? "video/mp4"
          : "application/octet-stream",
        processingTime: processingTime + " seconds"
      });
    }
  );
});

// Secure file delivery
app.get("/files/:filename", (req, res) => {
  const filename = req.params.filename;

  if (!/^[a-f0-9-]+\.[a-zA-Z0-9]+$/i.test(filename)) {
    return res.status(400).send("Invalid filename");
  }

  const file = path.join(DOWNLOAD_DIR, filename);

  if (
    !fs.existsSync(file) ||
    !fs.statSync(file).isFile()
  ) {
    return res.status(404).send("File not found");
  }

  res.setHeader("X-Content-Type-Options", "nosniff");

  res.download(file, "QUBIX_" + filename, (error) => {
    if (error && !res.headersSent) {
      res.status(500).send("Download failed");
    }
  });
});

// Error handler
app.use((err, req, res, next) => {
  console.error("QUBIX request error:", err.message);

  if (res.headersSent) return next(err);

  res.status(500).json({
    success: false,
    message: "Something went wrong"
  });
});

// Start server
app.listen(PORT, "0.0.0.0", () => {
  console.log("QUBIX Secure Server running on port " + PORT);
});
