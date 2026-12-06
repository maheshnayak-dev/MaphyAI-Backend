import jwt from "jsonwebtoken";
import { userModel } from "../../models/user.model.js";
import { generateText } from "../../services/ai/aiservice.js";

// Optional authentication.
// Guests can use public AI features.
// Verified users can access their account-specific AI tools.
const getOptionalUser = async (req) => {
  const token = req.cookies?.user_token;

  if (!token) {
    return null;
  }

  const jwtSecret = process.env.JWT_SECRET;

  if (!jwtSecret) {
    throw new Error("JWT_SECRET is not configured");
  }

  let payload;

  try {
    payload = jwt.verify(token, jwtSecret);
  } catch (error) {
    // Invalid or expired tokens are treated as guests.
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError" ||
      error.name === "NotBeforeError"
    ) {
      return null;
    }

    throw error;
  }

  if (!payload || typeof payload !== "object" || !payload.userId) {
    return null;
  }

  // Only a verified token can identify the user.
  return await userModel.findOne({ userId: payload.userId }).lean();
};

export const testAI = async (req, res) => {
  try {
    const { prompt, prevMessages = [] } = req.body ?? {};

    // 1. Validate prompt
    if (typeof prompt !== "string" || !prompt.trim()) {
      return res.status(400).json({
        message: "Prompt cannot be empty",
        success: false,
      });
    }

    // 2. Optional authentication
    // Returns null when the visitor is not logged in.
    const user = await getOptionalUser(req);

    // 3. Configure streaming
    res.status(200);

    res.setHeader("Content-Type", "text/plain; charset=utf-8");

    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }

    // 4. Generate AI response
    // user = null for guests
    // user = verified account for logged-in users
    const stream = generateText({
      prompt: prompt.trim(),
      prevMessages: Array.isArray(prevMessages) ? prevMessages : [],
      user,
    });

    // 5. Stream response
    for await (const chunk of stream) {
      if (res.destroyed || res.writableEnded) {
        break;
      }

      res.write(chunk);
    }

    // 6. End response
    if (!res.destroyed && !res.writableEnded) {
      res.end();
    }
  } catch (error) {
    console.error("Error in testAI controller:", error);

    if (res.headersSent) {
      if (!res.destroyed && !res.writableEnded) {
        res.end();
      }
      return;
    }

    return res.status(error?.status === 503 ? 503 : 500).json({
      message:
        error?.status === 503
          ? "MaphyAI is temporarily unavailable. Please try again."
          : "Internal Server Error",
      success: false,
    });
  }
};
