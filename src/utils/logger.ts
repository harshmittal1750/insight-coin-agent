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
  level: config.logLevel,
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

