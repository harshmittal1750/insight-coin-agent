import mongoose from "mongoose";
import { logger } from "../../utils/logger";
import { config } from "../../config";

/**
 * MongoDB Database Connection Service
 * Manages connection to MongoDB and provides connection status
 */
class DatabaseService {
  private isConnected: boolean = false;
  private connectionAttempts: number = 0;
  private maxRetries: number = 3;

  /**
   * Connect to MongoDB
   */
  public async connect(): Promise<void> {
    if (this.isConnected) {
      logger.info("📊 Already connected to MongoDB");
      return;
    }

    if (!config.mongodb.uri) {
      logger.warn("⚠️ MongoDB URI not configured, database features disabled");
      return;
    }

    try {
      logger.info("📊 Connecting to MongoDB...");

      await mongoose.connect(config.mongodb.uri, {
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 45000,
      });

      this.isConnected = true;
      this.connectionAttempts = 0;

      logger.info("✅ Connected to MongoDB successfully");

      // Set up connection event handlers
      mongoose.connection.on("disconnected", () => {
        logger.warn("⚠️ MongoDB disconnected");
        this.isConnected = false;
      });

      mongoose.connection.on("error", (error) => {
        logger.error("❌ MongoDB connection error:", error);
        this.isConnected = false;
      });

      mongoose.connection.on("reconnected", () => {
        logger.info("✅ MongoDB reconnected");
        this.isConnected = true;
      });
    } catch (error) {
      this.connectionAttempts++;
      logger.error(
        `❌ Failed to connect to MongoDB (attempt ${this.connectionAttempts}/${this.maxRetries}):`,
        error
      );

      if (this.connectionAttempts < this.maxRetries) {
        logger.info(
          `🔄 Retrying MongoDB connection in 5 seconds...`
        );
        await new Promise((resolve) => setTimeout(resolve, 5000));
        return this.connect();
      } else {
        logger.error(
          "❌ Max MongoDB connection attempts reached, database features disabled"
        );
      }
    }
  }

  /**
   * Disconnect from MongoDB
   */
  public async disconnect(): Promise<void> {
    if (!this.isConnected) {
      return;
    }

    try {
      await mongoose.connection.close();
      this.isConnected = false;
      logger.info("✅ Disconnected from MongoDB");
    } catch (error) {
      logger.error("❌ Error disconnecting from MongoDB:", error);
    }
  }

  /**
   * Check if connected to MongoDB
   */
  public isDbConnected(): boolean {
    return this.isConnected && mongoose.connection.readyState === 1;
  }

  /**
   * Get connection status
   */
  public getConnectionStatus(): {
    connected: boolean;
    readyState: string;
    host?: string;
    database?: string;
  } {
    const readyStates = {
      0: "disconnected",
      1: "connected",
      2: "connecting",
      3: "disconnecting",
    };

    return {
      connected: this.isConnected,
      readyState:
        readyStates[mongoose.connection.readyState as keyof typeof readyStates] ||
        "unknown",
      host: mongoose.connection.host,
      database: mongoose.connection.name,
    };
  }

  /**
   * Ensure connection is established
   * Useful for lazy initialization
   */
  public async ensureConnection(): Promise<boolean> {
    if (this.isDbConnected()) {
      return true;
    }

    if (!config.mongodb.uri) {
      return false;
    }

    await this.connect();
    return this.isDbConnected();
  }
}

// Export singleton instance
export const databaseService = new DatabaseService();

