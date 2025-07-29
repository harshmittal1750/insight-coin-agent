import winston from "winston";
import { config } from "../config";

// Custom log format
const logFormat = winston.format.combine(
  winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
  winston.format.errors({ stack: true }),
  winston.format.printf(({ level, message, timestamp, stack }) => {
    if (stack) {
      return `${timestamp} [${level.toUpperCase()}]: ${message}\n${stack}`;
    }
    return `${timestamp} [${level.toUpperCase()}]: ${message}`;
  })
);

// Create logger instance
export const logger = winston.createLogger({
  level: config.bot.logLevel,
  format: logFormat,
  transports: [
    // Console transport
    new winston.transports.Console({
      format: winston.format.combine(winston.format.colorize(), logFormat),
    }),

    // File transport for all logs
    new winston.transports.File({
      filename: "logs/app.log",
      maxsize: 10 * 1024 * 1024, // 10MB
      maxFiles: 5,
    }),

    // Error-only file transport
    new winston.transports.File({
      filename: "logs/error.log",
      level: "error",
      maxsize: 10 * 1024 * 1024, // 10MB
      maxFiles: 5,
    }),
  ],

  // Handle uncaught exceptions
  exceptionHandlers: [
    new winston.transports.File({ filename: "logs/exceptions.log" }),
  ],

  // Handle unhandled rejections
  rejectionHandlers: [
    new winston.transports.File({ filename: "logs/rejections.log" }),
  ],
});

// Utility functions for structured logging
export const logSurgeDetected = (
  tokenSymbol: string,
  percentage: number,
  timeframe: string
): void => {
  logger.info(
    `🚀 SURGE DETECTED: ${tokenSymbol} increased ${percentage.toFixed(
      2
    )}% in ${timeframe}`,
    {
      event: "surge_detected",
      token: tokenSymbol,
      percentage,
      timeframe,
    }
  );
};

export const logTweetPosted = (
  tokenSymbol: string,
  tweetId: string,
  content: string
): void => {
  logger.info(`📱 TWEET POSTED: ${tokenSymbol} - Tweet ID: ${tweetId}`, {
    event: "tweet_posted",
    token: tokenSymbol,
    tweetId,
    content: content.substring(0, 100) + "...",
  });
};

export const logAPIError = (
  apiName: string,
  error: Error,
  statusCode?: number
): void => {
  logger.error(`❌ ${apiName} API Error: ${error.message}`, {
    event: "api_error",
    api: apiName,
    error: error.message,
    statusCode,
    stack: error.stack,
  });
};

export const logDuplicateSkipped = (
  tokenSymbol: string,
  lastProcessed: Date
): void => {
  logger.info(
    `⏭️ DUPLICATE SKIPPED: ${tokenSymbol} already processed at ${lastProcessed.toISOString()}`,
    {
      event: "duplicate_skipped",
      token: tokenSymbol,
      lastProcessed,
    }
  );
};

export const logBotStarted = (): void => {
  logger.info("🤖 Crypto Surge Detection Bot Started", {
    event: "bot_started",
    timestamp: new Date().toISOString(),
  });
};

export const logBotStopped = (): void => {
  logger.info("🛑 Crypto Surge Detection Bot Stopped", {
    event: "bot_stopped",
    timestamp: new Date().toISOString(),
  });
};

export const logCronExecution = (
  duration: number,
  surgesFound: number,
  tweetsPosted: number
): void => {
  logger.info(
    `⏰ CRON EXECUTION COMPLETED: ${duration}ms, ${surgesFound} surges found, ${tweetsPosted} tweets posted`,
    {
      event: "cron_execution",
      duration,
      surgesFound,
      tweetsPosted,
    }
  );
};
