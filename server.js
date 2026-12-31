
const http = require("http");

const PORT = process.env.PORT || 3000;

function send(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(JSON.stringify(data));
}

function isHost(host, domain) {
  return host === domain || host.endsWith("." + domain);
}

const server = http.createServer((req, res) => {

  if (req.method === "OPTIONS") {
    return send(res, 200, { success: true });
  }

  if (req.method === "GET" && req.url === "/health") {
    return send(res, 200, {
      success: true,
      app: "QUBIX API",
      status: "online"
    });
  }

  if (req.method !== "POST" || req.url !== "/api/check") {
    return send(res, 404, {
      success: false,
      message: "Endpoint not found"
    });
  }

  let body = "";

  req.on("data", chunk => {
    body += chunk;
    if (body.length > 10000) req.destroy();
  });

  req.on("end", () => {
    try {
      const data = JSON.parse(body);
      const link = String(data.link || "").trim();

      if (!link || link.length > 4096) {
        return send(res, 400, {
          success: false,
          message: "Invalid video link"
        });
      }

      const url = new URL(link);

      if (url.protocol !== "https:" && url.protocol !== "http:") {
        return send(res, 400, {
          success: false,
          message: "Only HTTP and HTTPS links are supported"
        });
      }

      if (url.username || url.password) {
        return send(res, 400, {
          success: false,
          message: "Links containing credentials are not supported"
        });
      }

      const host = url.hostname.toLowerCase();

      let platform = "website";
      let message = "Check whether this URL points to an accessible direct video file.";

      if (isHost(host, "youtube.com") || isHost(host, "youtu.be")) {
        platform = "youtube";
        message = "Use an authorized YouTube download integration.";
      } else if (isHost(host, "instagram.com")) {
        platform = "instagram";
        message = "Use an authorized Instagram media integration.";
      } else if (isHost(host, "facebook.com") || isHost(host, "fb.watch")) {
        platform = "facebook";
        message = "Use an authorized Facebook media integration.";
      } else if (isHost(host, "tiktok.com")) {
        platform = "tiktok";
        message = "Use an authorized TikTok media integration.";
      }

      return send(res, 200, {
        success: true,
        app: "QUBIX",
        platform: platform,
        message: message,
        requiresAuthorizedMediaSource: platform !== "website"
      });

    } catch (error) {
      return send(res, 400, {
        success: false,
        message: "Invalid request or URL"
      });
    }
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("QUBIX API running on port " + PORT);
});
