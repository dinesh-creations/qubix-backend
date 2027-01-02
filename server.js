
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();

const PORT = process.env.PORT || 3000;

const PUBLIC_BASE_URL = (
  process.env.PUBLIC_BASE_URL ||
  "https://qubix-backend-m0ra.onrender.com"
).replace(/\/+$/, "");

const DOWNLOAD_DIR = path.join(__dirname, "downloads");

const MAX_CONCURRENT_DOWNLOADS = 2;
const FILE_LIFETIME = 2 * 60 * 60 * 1000;
const DOWNLOAD_TIMEOUT = 180000;

let activeDownloads = 0;

if (!fs.existsSync(DOWNLOAD_DIR)) {
  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
}

app.set("trust proxy", 1);

app.use(
  helmet({
    crossOriginResourcePolicy: {
      policy: "cross-origin"
    }
  })
);

const allowedOrigins = [
  "https://dinesh-creations.github.io",
  "https://hoppscotch.io",
  "https://app.hoppscotch.io"
];

app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error("Origin not allowed"));
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type"]
  })
);

app.use(express.json({ limit: "10kb" }));

const checkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false
});

const downloadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false
});

function isValidInstagramUrl(value) {
  try {
    const url = new URL(value);

    if (url.protocol !== "https:") return false;
    if (url.username || url.password) return false;
    if (url.port) return false;

    const host = url.hostname.toLowerCase();

    if (
      host !== "instagram.com" &&
      host !== "www.instagram.com"
    ) {
      return false;
    }

    return /^\/(reel|reels|p|tv|stories)\//i.test(
      url.pathname
    );

  } catch (error) {
    return false;
  }
}

function cleanupOldFiles() {
  try {
    const files = fs.readdirSync(DOWNLOAD_DIR);
    const now = Date.now();

    for (const file of files) {
      const filePath = path.join(DOWNLOAD_DIR, file);

      try {
        const stats = fs.statSync(filePath);

        if (
          stats.isFile() &&
          now - stats.mtimeMs > FILE_LIFETIME
        ) {
          fs.unlinkSync(filePath);
          console.log("Old file deleted:", file);
        }
      } catch (error) {
        console.log("Cleanup error:", error.message);
      }
    }
  } catch (error) {
    console.log("Cleanup failed:", error.message);
  }
}

cleanupOldFiles();

const cleanupTimer = setInterval(
  cleanupOldFiles,
  30 * 60 * 1000
);

cleanupTimer.unref();

app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "QUBIX Secure Server is running"
  });
});

app.get("/health", (req, res) => {
  res.json({
    success: true,
    status: "healthy"
  });
});

app.post(
  "/api/check",
  checkLimiter,
  (req, res) => {
    const link = req.body && req.body.link;

    if (!link || !isValidInstagramUrl(link)) {
      return res.status(400).json({
        success: false,
        valid: false,
        error: "Invalid Instagram link"
      });
    }

    return res.json({
      success: true,
      valid: true,
      message: "Instagram link is valid"
    });
  }
);

app.post(
  "/api/download",
  downloadLimiter,
  (req, res) => {
    const startedAt = Date.now();

    const link = req.body && req.body.link;
    const quality =
      (req.body && req.body.quality) || "Auto";

    if (!link || !isValidInstagramUrl(link)) {
      return res.status(400).json({
        success: false,
        error: "Invalid Instagram link"
      });
    }

    const qualityLimits = {
      "Auto": null,
      "1080p": 1080,
      "720p": 720,
      "480p": 480
    };

    if (
      !Object.prototype.hasOwnProperty.call(
        qualityLimits,
        quality
      )
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid video quality"
      });
    }

    if (activeDownloads >= MAX_CONCURRENT_DOWNLOADS) {
      return res.status(429).json({
        success: false,
        error: "Server is busy. Please try again later."
      });
    }

    cleanupOldFiles();

    activeDownloads++;

    const id = crypto.randomUUID();

    const outputTemplate = path.join(
      DOWNLOAD_DIR,
      id + ".%(ext)s"
    );

    let formatSelector;

    if (quality === "Auto") {
      formatSelector = "best[ext=mp4]/best";
    } else {
      const maxHeight = qualityLimits[quality];

      formatSelector =
        "best[height<=" + maxHeight + "][ext=mp4]" +
        "/best[height<=" + maxHeight + "]" +
        "/best";
    }

    const args = [
      "--ignore-config",
      "--no-cache-dir",
      "--no-playlist",
      "--no-warnings",
      "--socket-timeout",
      "20",
      "--retries",
      "2",
      "--fragment-retries",
      "2",
      "--concurrent-fragments",
      "4",
      "--max-filesize",
      "500M",
      "--format",
      formatSelector,
      "--output",
      outputTemplate,
      "--print",
      "after_move:filepath",
      link
    ];

    console.log(
      "QUBIX download started. Quality:",
      quality,
      "Format:",
      formatSelector
    );

    execFile(
      "python3",
      ["-m", "yt_dlp", ...args],
      {
        timeout: DOWNLOAD_TIMEOUT,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true
      },
      (error, stdout, stderr) => {
        activeDownloads--;

        console.log(
          "QUBIX processing time:",
          ((Date.now() - startedAt) / 1000).toFixed(2)
        );

        if (error) {
          console.log(
            "QUBIX yt-dlp error:",
            (stderr || error.message).slice(-4000)
          );

          return res.status(422).json({
            success: false,
            error: "Video processing failed"
          });
        }

        const outputLines = (stdout || "")
          .trim()
          .split(/\r?\n/);

        const finalPath =
          outputLines[outputLines.length - 1];

        if (!finalPath) {
          console.log(
            "QUBIX: No output file path returned"
          );

          return res.status(422).json({
            success: false,
            error: "Video file not found"
          });
        }

        const resolvedPath = path.resolve(finalPath);
        const resolvedDir = path.resolve(DOWNLOAD_DIR);

        if (
          !resolvedPath.startsWith(
            resolvedDir + path.sep
          ) ||
          !fs.existsSync(resolvedPath) ||
          !fs.statSync(resolvedPath).isFile()
        ) {
          console.log(
            "QUBIX: Invalid or missing output file"
          );

          return res.status(422).json({
            success: false,
            error: "Downloaded file not found"
          });
        }

        const fileName = path.basename(resolvedPath);

        const extension =
          path.extname(fileName).toLowerCase();

        const mimeTypes = {
          ".mp4": "video/mp4",
          ".webm": "video/webm",
          ".mkv": "video/x-matroska",
          ".mov": "video/quicktime"
        };

        const mimeType =
          mimeTypes[extension] ||
          "application/octet-stream";

        const downloadUrl =
          PUBLIC_BASE_URL +
          "/files/" +
          encodeURIComponent(fileName);

        console.log(
          "QUBIX download successful:",
          fileName,
          "Requested quality:",
          quality
        );

        return res.json({
          success: true,
          downloadUrl: downloadUrl,
          fileName: fileName,
          mimeType: mimeType,
          selectedQuality: quality
        });
      }
    );
  }
);

app.get("/files/:filename", (req, res) => {
  const fileName = req.params.filename;

  if (
    !/^[a-f0-9-]{36}\.(mp4|webm|mkv|mov)$/i.test(
      fileName
    )
  ) {
    return res.status(400).json({
      success: false,
      error: "Invalid file name"
    });
  }

  const filePath = path.join(
    DOWNLOAD_DIR,
    fileName
  );

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({
      success: false,
      error: "File not found or expired"
    });
  }

  return res.sendFile(filePath, {
    headers: {
      "Content-Disposition":
        'attachment; filename="' + fileName + '"'
    }
  });
});

app.use((err, req, res, next) => {
  console.log(
    "QUBIX server error:",
    err.message
  );

  if (res.headersSent) {
    return next(err);
  }

  return res.status(500).json({
    success: false,
    error: "Internal server error"
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(
    "QUBIX Secure Server running on port " + PORT
  );
});
