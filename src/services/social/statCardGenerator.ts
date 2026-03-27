import { createCanvas, loadImage, registerFont, Canvas } from "canvas";
import * as fs from "fs/promises";
import * as path from "path";
import { SurgeDetection, AIAnalysis, VolumeSpikeAlert, DepegAlert } from "../../types";
import { logger } from "../../utils/logger";
import {
  formatPrice,
  formatMarketCap,
  getNetworkEmoji,
  getNetworkDisplayName,
  getEnhancedTokenInfo,
  getSurgeTypeDetailed,
  isLikelyStablecoin,
} from "../../utils/tokenUtils";
import { getChartsDir } from "../../utils/paths";

export interface StatCardOptions {
  surge: SurgeDetection;
  analysis?: AIAnalysis;
  botName?: string;
  botHandle?: string;
}

export interface StatCardResult {
  imagePath: string;
  width: number;
  height: number;
}

export interface VolumeSpikeCardOptions {
  alert: VolumeSpikeAlert;
  botName?: string;
  botHandle?: string;
}

export interface DepegCardOptions {
  alert: DepegAlert;
  botName?: string;
  botHandle?: string;
}

export class StatCardGenerator {
  private readonly cardWidth = 1200;
  private readonly cardHeight = 675; // 16:9 aspect ratio for optimal Twitter display
  private readonly backgroundColor = "#F8FAFC"; // Off-white/very light gray
  private readonly accentColor = "#3B82F6"; // Blue accent
  private readonly successColor = "#10B981"; // Green for surges
  private readonly dangerColor = "#EF4444"; // Red for crashes
  private readonly textPrimary = "#0F172A"; // Dark blue/black for text
  private readonly textSecondary = "#64748B"; // Medium gray for secondary text
  private readonly borderColor = "#E2E8F0"; // Light gray for borders
  private readonly outputDir = getChartsDir();
  private readonly logoPath = "./chain_alpha_ai.png";
  private fontsRegistered = false;

  constructor() {
    this.ensureOutputDir();
    this.registerFonts();
  }

  /**
   * Register custom fonts for reliable cross-platform rendering
   */
  private registerFonts(): void {
    if (this.fontsRegistered) return;

    try {
      const fontsDir = path.join(process.cwd(), "public/inter/static");

      // Register Inter font family - using 24pt versions for better quality
      registerFont(path.join(fontsDir, "Inter_24pt-Bold.ttf"), {
        family: "Inter",
        weight: "bold",
      });

      registerFont(path.join(fontsDir, "Inter_24pt-SemiBold.ttf"), {
        family: "Inter",
        weight: "600",
      });

      registerFont(path.join(fontsDir, "Inter_24pt-Regular.ttf"), {
        family: "Inter",
        weight: "normal",
      });

      this.fontsRegistered = true;
      logger.info(
        "✅ Inter fonts registered successfully from public/inter/static"
      );
    } catch (error) {
      logger.warn(
        "Could not register Inter fonts, using Arial fallback:",
        error
      );
      this.fontsRegistered = true;
    }
  }

  /**
   * Generate a stat card image for a surge/crash alert
   */
  public async generateStatCard(
    options: StatCardOptions
  ): Promise<StatCardResult> {
    const {
      surge,
      analysis,
      botName = "InsightCoin",
      botHandle = "@InsightCoinAI",
    } = options;

    logger.info(`🎨 Generating stat card for ${surge.token.symbol}...`);

    // Create canvas
    const canvas = createCanvas(this.cardWidth, this.cardHeight);
    const ctx = canvas.getContext("2d");

    // Draw background
    this.drawBackground(ctx);

    // Draw header section (bot logo + name)
    await this.drawHeader(ctx, botName, botHandle);

    // Draw main alert section
    this.drawAlertSection(ctx, surge);

    // Draw token info section
    this.drawTokenInfo(ctx, surge);

    // Draw footer with timestamp and disclaimer
    this.drawFooter(ctx, surge);

    // Add subtle branding elements
    this.drawBrandingElements(ctx);

    // Save the image
    const timestamp = Date.now();
    const filename = `stat_card_${surge.token.symbol.toLowerCase()}_${timestamp}.png`;
    const filepath = path.join(this.outputDir, filename);

    const buffer = canvas.toBuffer("image/png");
    await fs.writeFile(filepath, buffer);

    logger.info(`✅ Stat card generated: ${filepath}`);

    return {
      imagePath: filepath,
      width: this.cardWidth,
      height: this.cardHeight,
    };
  }

  /**
   * Draw the background with gradient
   */
  private drawBackground(ctx: any): void {
    // Base color - off-white
    ctx.fillStyle = this.backgroundColor;
    ctx.fillRect(0, 0, this.cardWidth, this.cardHeight);

    // Add very subtle gradient overlay
    const gradient = ctx.createLinearGradient(
      0,
      0,
      this.cardWidth,
      this.cardHeight
    );
    gradient.addColorStop(0, "rgba(59, 130, 246, 0.02)");
    gradient.addColorStop(1, "rgba(16, 185, 129, 0.02)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, this.cardWidth, this.cardHeight);

    // Add subtle grid pattern
    ctx.strokeStyle = "rgba(0, 0, 0, 0.03)";
    ctx.lineWidth = 1;
    const gridSize = 50;
    for (let x = 0; x < this.cardWidth; x += gridSize) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.cardHeight);
      ctx.stroke();
    }
    for (let y = 0; y < this.cardHeight; y += gridSize) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(this.cardWidth, y);
      ctx.stroke();
    }

    // Add border for cleaner edge
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, this.cardWidth, this.cardHeight);
  }

  /**
   * Draw header with bot logo and name
   */
  private async drawHeader(
    ctx: any,
    botName: string,
    botHandle: string
  ): Promise<void> {
    const headerY = 60;
    const logoSize = 100;
    const logoX = 60;
    const logoY = headerY - logoSize / 2;

    // Draw actual bot logo
    try {
      const logo = await loadImage(this.logoPath);

      // Draw logo with proper sizing
      ctx.save();
      ctx.drawImage(logo, logoX, logoY, logoSize, logoSize);
      ctx.restore();

      logger.info("✅ Logo loaded and drawn successfully");
    } catch (error) {
      logger.warn("Could not load logo, using fallback:", error);

      // Fallback: Draw a simple geometric logo
      ctx.fillStyle = this.accentColor;
      ctx.beginPath();
      ctx.arc(
        logoX + logoSize / 2,
        logoY + logoSize / 2,
        logoSize / 2,
        0,
        Math.PI * 2
      );
      ctx.fill();

      // Add "AI" text in the circle
      ctx.fillStyle = "#FFFFFF"; // White text on blue circle
      ctx.font = "bold 18px Inter, Arial, Helvetica, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("AI", logoX + logoSize / 2, logoY + logoSize / 2);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
    }

    // Draw bot name - using Inter with fallback
    const nameX = logoX + logoSize + 15;
    ctx.font = "bold 32px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.textPrimary;
    ctx.fillText(botName, nameX, headerY);

    // Draw bot handle
    ctx.font = "24px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.textSecondary;
    ctx.fillText(botHandle, nameX, headerY + 35);
  }

  /**
   * Draw the main alert section
   */
  private drawAlertSection(ctx: any, surge: SurgeDetection): void {
    const centerY = 200;
    const isUp = surge.direction === "up";
    const alertColor = isUp ? this.successColor : this.dangerColor;
    const isStablecoin = isLikelyStablecoin(surge.token.symbol, surge.token.name);
    const alertText = getSurgeTypeDetailed(
      surge.surgePercentage,
      surge.direction,
      isStablecoin
    );
    const emoji = isUp ? "+" : "-"; // Use ASCII-safe characters for cross-platform rendering

    // Draw alert type with arrow
    ctx.font = "bold 48px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = alertColor;
    const alertFullText = `${emoji} ${alertText}`;
    const alertWidth = ctx.measureText(alertFullText).width;
    const alertX = (this.cardWidth - alertWidth) / 2;
    ctx.fillText(alertFullText, alertX, centerY);

    // Draw token symbol with large, bold text
    ctx.font = "bold 96px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.textPrimary;
    const tokenText = `$${surge.token.symbol}`;
    const tokenWidth = ctx.measureText(tokenText).width;
    const tokenX = (this.cardWidth - tokenWidth) / 2;
    ctx.fillText(tokenText, tokenX, centerY + 100);

    // Draw percentage change with color
    ctx.font = "bold 72px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = alertColor;
    const sign = isUp ? "+" : "";
    const percentText = `${sign}${surge.surgePercentage.toFixed(2)}%`;
    const percentWidth = ctx.measureText(percentText).width;
    const percentX = (this.cardWidth - percentWidth) / 2;
    ctx.fillText(percentText, percentX, centerY + 190);

    // Draw timeframe
    ctx.font = "28px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.textSecondary;
    const timeText = `in ${this.formatTimeframe(surge.timeframe)}`;
    const timeWidth = ctx.measureText(timeText).width;
    const timeX = (this.cardWidth - timeWidth) / 2;
    ctx.fillText(timeText, timeX, centerY + 230);
  }

  /**
   * Draw token info section (price, market cap, network)
   */
  private drawTokenInfo(ctx: any, surge: SurgeDetection): void {
    const infoY = 480;
    const leftX = 100;
    const centerX = this.cardWidth / 2;
    const rightX = this.cardWidth - 100;

    // Get enhanced info
    const enhancedInfo = getEnhancedTokenInfo(surge.token);

    // Draw price with icon
    this.drawInfoItemWithIcon(
      ctx,
      "Price",
      `$${formatPrice(surge.token.current_price)}`,
      leftX,
      infoY,
      "left",
      "dollar"
    );

    // Draw market cap with icon
    this.drawInfoItemWithIcon(
      ctx,
      "Market Cap",
      formatMarketCap(surge.token.market_cap),
      centerX,
      infoY,
      "center",
      "chart"
    );

    // Draw network if available
    if (enhancedInfo?.network) {
      const networkName = getNetworkDisplayName(enhancedInfo.network);
      this.drawInfoItemWithIcon(
        ctx,
        "Network",
        networkName,
        rightX,
        infoY,
        "right",
        "network"
      );
    } else {
      // Draw volume as fallback
      this.drawInfoItemWithIcon(
        ctx,
        "24h Volume",
        `$${this.formatVolume(surge.token.volume_24h)}`,
        rightX,
        infoY,
        "right",
        "volume"
      );
    }
  }

  /**
   * Draw a professional icon
   */
  private drawIcon(
    ctx: any,
    type: "dollar" | "chart" | "network" | "volume",
    x: number,
    y: number,
    size: number
  ): void {
    ctx.save();

    const iconColor = this.accentColor;
    const centerX = x + size / 2;
    const centerY = y + size / 2;

    switch (type) {
      case "dollar":
        // Draw dollar sign in circle
        ctx.strokeStyle = iconColor;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(centerX, centerY, size / 2, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = iconColor;
        ctx.font = `bold ${size * 0.6}px Inter, Arial, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("$", centerX, centerY);
        break;

      case "chart":
        // Draw bar chart icon
        ctx.fillStyle = iconColor;
        const barWidth = size / 5;
        const spacing = size / 6;

        // Three bars of different heights
        ctx.fillRect(x + spacing, y + size * 0.5, barWidth, size * 0.5);
        ctx.fillRect(
          x + spacing * 2 + barWidth,
          y + size * 0.2,
          barWidth,
          size * 0.8
        );
        ctx.fillRect(
          x + spacing * 3 + barWidth * 2,
          y + size * 0.35,
          barWidth,
          size * 0.65
        );
        break;

      case "network":
        // Draw network/globe icon
        ctx.strokeStyle = iconColor;
        ctx.lineWidth = 2;

        // Circle
        ctx.beginPath();
        ctx.arc(centerX, centerY, size / 2, 0, Math.PI * 2);
        ctx.stroke();

        // Horizontal lines
        ctx.beginPath();
        ctx.moveTo(x, centerY);
        ctx.lineTo(x + size, centerY);
        ctx.stroke();

        // Vertical ellipse
        ctx.beginPath();
        ctx.ellipse(centerX, centerY, size / 5, size / 2, 0, 0, Math.PI * 2);
        ctx.stroke();
        break;

      case "volume":
        // Draw volume bars icon
        ctx.fillStyle = iconColor;
        const numBars = 4;
        const volBarWidth = size / (numBars * 2);

        for (let i = 0; i < numBars; i++) {
          const barHeight = ((i + 1) / numBars) * size;
          const barX = x + (i * size) / numBars + volBarWidth / 2;
          const barY = y + size - barHeight;
          ctx.fillRect(barX, barY, volBarWidth, barHeight);
        }
        break;
    }

    ctx.restore();
  }

  /**
   * Draw an info item with professional icon (label + value)
   */
  private drawInfoItemWithIcon(
    ctx: any,
    label: string,
    value: string,
    x: number,
    y: number,
    align: "left" | "center" | "right",
    iconType: "dollar" | "chart" | "network" | "volume"
  ): void {
    const iconSize = 20;
    const iconPadding = 8;

    ctx.textAlign = align;

    // Calculate icon position based on alignment
    let iconX = x;
    if (align === "center") {
      const labelWidth = ctx.measureText(label).width;
      iconX = x - labelWidth / 2 - iconSize - iconPadding;
    } else if (align === "right") {
      const labelWidth = ctx.measureText(label).width;
      iconX = x - labelWidth - iconSize - iconPadding;
    }

    // Draw icon
    this.drawIcon(ctx, iconType, iconX, y - 16, iconSize);

    // Draw label with padding for icon
    ctx.font = "22px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.textSecondary;

    let labelX = x;
    if (align === "left") {
      labelX = x + iconSize + iconPadding;
      ctx.textAlign = "left";
    }
    ctx.fillText(label, labelX, y);

    // Draw value
    ctx.font = "bold 28px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.textPrimary;
    ctx.fillText(value, x, y + 35);

    // Reset alignment
    ctx.textAlign = "left";
  }

  /**
   * Draw footer with timestamp and disclaimer
   */
  private drawFooter(ctx: any, _surge?: SurgeDetection): void {
    const footerY = this.cardHeight - 60;

    // Draw timestamp
    ctx.font = "20px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.textSecondary;
    const timestamp = new Date().toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    ctx.fillText(`${timestamp}`, 60, footerY);

    // Draw disclaimer (right-aligned)
    ctx.textAlign = "right";
    ctx.fillText("NFA • DYOR", this.cardWidth - 60, footerY);
    ctx.textAlign = "left";
  }

  /**
   * Draw subtle branding elements
   */
  private drawBrandingElements(ctx: any): void {
    // Draw subtle corner accents with lighter opacity for white background
    ctx.strokeStyle = this.accentColor;
    ctx.lineWidth = 3;

    // Top-left corner
    ctx.beginPath();
    ctx.moveTo(40, 100);
    ctx.lineTo(40, 40);
    ctx.lineTo(100, 40);
    ctx.stroke();

    // Bottom-right corner
    ctx.beginPath();
    ctx.moveTo(this.cardWidth - 40, this.cardHeight - 100);
    ctx.lineTo(this.cardWidth - 40, this.cardHeight - 40);
    ctx.lineTo(this.cardWidth - 100, this.cardHeight - 40);
    ctx.stroke();

    // Add decorative line under header
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(60, 120);
    ctx.lineTo(this.cardWidth - 60, 120);
    ctx.stroke();
  }

  /**
   * Generate a stat card image for a volume spike alert
   */
  public async generateVolumeSpikeCard(
    options: VolumeSpikeCardOptions
  ): Promise<StatCardResult> {
    const {
      alert,
      botName = "InsightCoin",
      botHandle = "@InsightCoinAI",
    } = options;

    logger.info(`Generating volume spike stat card for ${alert.token.symbol}...`);

    const canvas = createCanvas(this.cardWidth, this.cardHeight);
    const ctx = canvas.getContext("2d");

    this.drawBackground(ctx);
    await this.drawHeader(ctx, botName, botHandle);
    this.drawVolumeSpikeAlertSection(ctx, alert);
    this.drawVolumeSpikeInfo(ctx, alert);
    this.drawFooter(ctx);
    this.drawBrandingElements(ctx);

    const timestamp = Date.now();
    const filename = `volume_spike_${alert.token.symbol.toLowerCase()}_${timestamp}.png`;
    const filepath = path.join(this.outputDir, filename);

    const buffer = canvas.toBuffer("image/png");
    await fs.writeFile(filepath, buffer);

    logger.info(`Volume spike stat card generated: ${filepath}`);

    return {
      imagePath: filepath,
      width: this.cardWidth,
      height: this.cardHeight,
    };
  }

  /**
   * Generate a stat card image for a stablecoin depeg alert
   */
  public async generateDepegCard(
    options: DepegCardOptions
  ): Promise<StatCardResult> {
    const {
      alert,
      botName = "InsightCoin",
      botHandle = "@InsightCoinAI",
    } = options;

    logger.info(`Generating depeg stat card for ${alert.symbol}...`);

    const canvas = createCanvas(this.cardWidth, this.cardHeight);
    const ctx = canvas.getContext("2d");

    this.drawBackground(ctx);
    await this.drawHeader(ctx, botName, botHandle);
    this.drawDepegAlertSection(ctx, alert);
    this.drawDepegInfo(ctx, alert);
    this.drawFooter(ctx);
    this.drawBrandingElements(ctx);

    const timestamp = Date.now();
    const filename = `depeg_${alert.symbol.toLowerCase()}_${timestamp}.png`;
    const filepath = path.join(this.outputDir, filename);

    const buffer = canvas.toBuffer("image/png");
    await fs.writeFile(filepath, buffer);

    logger.info(`Depeg stat card generated: ${filepath}`);

    return {
      imagePath: filepath,
      width: this.cardWidth,
      height: this.cardHeight,
    };
  }

  /**
   * Draw the volume spike alert section (center content)
   */
  private drawVolumeSpikeAlertSection(ctx: any, alert: VolumeSpikeAlert): void {
    const centerY = 200;
    const priceColor = alert.priceChange24h >= 0 ? this.successColor : this.dangerColor;

    // "VOLUME SPIKE" label
    ctx.font = "bold 48px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.accentColor;
    const labelText = "VOLUME SPIKE";
    const labelWidth = ctx.measureText(labelText).width;
    ctx.fillText(labelText, (this.cardWidth - labelWidth) / 2, centerY);

    // Token symbol
    ctx.font = "bold 96px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.textPrimary;
    const symbolText = `$${alert.token.symbol.toUpperCase()}`;
    const symbolWidth = ctx.measureText(symbolText).width;
    ctx.fillText(symbolText, (this.cardWidth - symbolWidth) / 2, centerY + 100);

    // Spike multiplier
    ctx.font = "bold 72px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = priceColor;
    const spikeText = `${alert.spikeMultiplier.toFixed(1)}x Average`;
    const spikeWidth = ctx.measureText(spikeText).width;
    ctx.fillText(spikeText, (this.cardWidth - spikeWidth) / 2, centerY + 190);

    // Price change line
    ctx.font = "28px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.textSecondary;
    const sign = alert.priceChange24h >= 0 ? "+" : "";
    const changeText = `24h Price: ${sign}${alert.priceChange24h.toFixed(1)}%`;
    const changeWidth = ctx.measureText(changeText).width;
    ctx.fillText(changeText, (this.cardWidth - changeWidth) / 2, centerY + 230);
  }

  /**
   * Draw volume spike info section (3-column)
   */
  private drawVolumeSpikeInfo(ctx: any, alert: VolumeSpikeAlert): void {
    const infoY = 480;
    const leftX = 100;
    const centerX = this.cardWidth / 2;
    const rightX = this.cardWidth - 100;

    this.drawInfoItemWithIcon(
      ctx, "Current Vol", `$${this.formatVolume(alert.currentVolume)}`,
      leftX, infoY, "left", "volume"
    );

    this.drawInfoItemWithIcon(
      ctx, "Avg Vol", `$${this.formatVolume(alert.averageVolume)}`,
      centerX, infoY, "center", "chart"
    );

    this.drawInfoItemWithIcon(
      ctx, "Price", `$${formatPrice(alert.token.current_price)}`,
      rightX, infoY, "right", "dollar"
    );
  }

  /**
   * Draw the depeg alert section (center content)
   */
  private drawDepegAlertSection(ctx: any, alert: DepegAlert): void {
    const centerY = 200;

    // "DEPEG ALERT" label
    ctx.font = "bold 48px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.dangerColor;
    const labelText = "DEPEG ALERT";
    const labelWidth = ctx.measureText(labelText).width;
    ctx.fillText(labelText, (this.cardWidth - labelWidth) / 2, centerY);

    // Stablecoin symbol
    ctx.font = "bold 96px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.textPrimary;
    const symbolText = `$${alert.symbol}`;
    const symbolWidth = ctx.measureText(symbolText).width;
    ctx.fillText(symbolText, (this.cardWidth - symbolWidth) / 2, centerY + 100);

    // Current price
    ctx.font = "bold 72px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.dangerColor;
    const priceText = `$${alert.currentPrice.toFixed(4)}`;
    const priceWidth = ctx.measureText(priceText).width;
    ctx.fillText(priceText, (this.cardWidth - priceWidth) / 2, centerY + 190);

    // Deviation line
    ctx.font = "28px Inter, Arial, Helvetica, sans-serif";
    ctx.fillStyle = this.textSecondary;
    const sign = alert.deviationPercent > 0 ? "+" : "";
    const direction = alert.direction === "above" ? "above" : "below";
    const devText = `${sign}${alert.deviationPercent.toFixed(2)}% ${direction} peg`;
    const devWidth = ctx.measureText(devText).width;
    ctx.fillText(devText, (this.cardWidth - devWidth) / 2, centerY + 230);
  }

  /**
   * Draw depeg info section (3-column)
   */
  private drawDepegInfo(ctx: any, alert: DepegAlert): void {
    const infoY = 480;
    const leftX = 100;
    const centerX = this.cardWidth / 2;
    const rightX = this.cardWidth - 100;

    this.drawInfoItemWithIcon(
      ctx, "Peg Target", "$1.0000",
      leftX, infoY, "left", "dollar"
    );

    const sign = alert.deviationPercent > 0 ? "+" : "";
    this.drawInfoItemWithIcon(
      ctx, "Deviation", `${sign}${alert.deviationPercent.toFixed(2)}%`,
      centerX, infoY, "center", "chart"
    );

    const dirLabel = alert.direction === "above" ? "Above Peg" : "Below Peg";
    this.drawInfoItemWithIcon(
      ctx, "Direction", dirLabel,
      rightX, infoY, "right", "network"
    );
  }

  /**
   * Format timeframe for display
   */
  private formatTimeframe(timeframe: string): string {
    const map: Record<string, string> = {
      "5min": "5 Minutes",
      "1hour": "1 Hour",
      "6hour": "6 Hours",
    };
    return map[timeframe] || timeframe;
  }

  /**
   * Format volume for display
   */
  private formatVolume(volume: number): string {
    if (volume >= 1e9) {
      return `${(volume / 1e9).toFixed(2)}B`;
    } else if (volume >= 1e6) {
      return `${(volume / 1e6).toFixed(2)}M`;
    } else if (volume >= 1e3) {
      return `${(volume / 1e3).toFixed(2)}K`;
    }
    return volume.toFixed(2);
  }

  /**
   * Ensure output directory exists
   */
  private async ensureOutputDir(): Promise<void> {
    try {
      await fs.mkdir(this.outputDir, { recursive: true });
    } catch (error) {
      logger.warn(`Could not create output directory: ${error}`);
    }
  }
}

// Singleton instance
export const statCardGenerator = new StatCardGenerator();
