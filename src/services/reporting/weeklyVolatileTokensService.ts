import { createCanvas, registerFont, CanvasRenderingContext2D, loadImage } from "canvas";
import { writeFileSync, mkdirSync, existsSync } from "fs";
import { join } from "path";
import { logger } from "../../utils/logger";
import { getChartsDir } from "../../utils/paths";
import { PostModel, TokenHistoryModel } from "../database/models";
import { databaseService } from "../database/connection";
import { subDays, startOfDay, endOfDay } from "date-fns";

export interface VolatileToken {
  symbol: string;
  name: string;
  tokenId?: string;
  totalSurges: number;
  avgSurgePercentage: number;
  maxSurgePercentage: number;
  minSurgePercentage: number;
  surgeCount: {
    up: number;
    down: number;
  };
  volatilityScore: number; // Custom score based on frequency + magnitude
  lastPrice: number;
  lastMarketCap: number;
  network?: string;
  logo?: string;
}

export interface WeeklyVolatileTokensResult {
  tokens: VolatileToken[];
  imagePath: string;
  tweetText: string;
  period: {
    start: Date;
    end: Date;
  };
}

export class WeeklyVolatileTokensService {
  private readonly outputDir = getChartsDir();

  constructor() {
    // Ensure charts directory exists
    if (!existsSync(this.outputDir)) {
      mkdirSync(this.outputDir, { recursive: true });
    }
    this.registerFonts();
  }

  private registerFonts(): void {
    try {
      const fontsDir = join(process.cwd(), "public/inter/static");
      registerFont(join(fontsDir, "Inter_24pt-Bold.ttf"), { family: "Inter", weight: "bold" });
      registerFont(join(fontsDir, "Inter_24pt-SemiBold.ttf"), { family: "Inter", weight: "600" });
      registerFont(join(fontsDir, "Inter_24pt-Regular.ttf"), { family: "Inter", weight: "normal" });
    } catch (error) {
      logger.warn("Could not register Inter fonts for volatile tokens chart:", error);
    }
  }

  /**
   * Calculate volatility score based on surge frequency and magnitude
   * Higher score = more volatile
   */
  private calculateVolatilityScore(
    totalSurges: number,
    avgSurgePercentage: number,
    maxSurgePercentage: number
  ): number {
    // Weighted formula:
    // - Frequency matters (more surges = more volatile)
    // - Average magnitude matters
    // - Max surge shows extreme volatility
    const frequencyWeight = totalSurges * 10;
    const avgMagnitudeWeight = Math.abs(avgSurgePercentage) * 2;
    const maxMagnitudeWeight = Math.abs(maxSurgePercentage) * 1.5;

    return frequencyWeight + avgMagnitudeWeight + maxMagnitudeWeight;
  }

  /**
   * Get most volatile tokens from the past week based on surge data
   */
  public async getWeeklyVolatileTokens(
    limit = 10,
    daysBack = 7
  ): Promise<VolatileToken[]> {
    try {
      if (!databaseService.isDbConnected()) {
        logger.warn("⚠️ Database not connected, cannot fetch volatile tokens");
        return [];
      }

      logger.info(
        `🔥 Analyzing volatility for the past ${daysBack} days...`
      );

      const endDate = endOfDay(new Date());
      const startDate = startOfDay(subDays(endDate, daysBack));

      // Aggregate surge data by token from PostModel
      const surgeData = await PostModel.aggregate([
        {
          $match: {
            postType: "surge",
            postedAt: { $gte: startDate, $lte: endDate },
            surgePercentage: { $exists: true },
            status: "posted",
          },
        },
        {
          $group: {
            _id: "$tokenSymbol",
            tokenName: { $first: "$tokenName" },
            tokenId: { $first: "$tokenId" },
            totalSurges: { $sum: 1 },
            avgSurgePercentage: { $avg: { $abs: "$surgePercentage" } },
            maxSurgePercentage: { $max: { $abs: "$surgePercentage" } },
            minSurgePercentage: { $min: { $abs: "$surgePercentage" } },
            upSurges: {
              $sum: {
                $cond: [{ $eq: ["$surgeDirection", "up"] }, 1, 0],
              },
            },
            downSurges: {
              $sum: {
                $cond: [{ $eq: ["$surgeDirection", "down"] }, 1, 0],
              },
            },
            lastPrice: { $last: "$price" },
            lastMarketCap: { $last: "$marketCap" },
            network: { $last: "$network" },
          },
        },
        {
          $match: {
            totalSurges: { $gte: 2 }, // At least 2 surges to be considered
          },
        },
        {
          $sort: { totalSurges: -1, avgSurgePercentage: -1 },
        },
      ]);

      logger.info(`📊 Found ${surgeData.length} tokens with surge activity`);

      // Calculate volatility scores and format data
      const volatileTokens: VolatileToken[] = surgeData
        .map((data) => {
          const volatilityScore = this.calculateVolatilityScore(
            data.totalSurges,
            data.avgSurgePercentage,
            data.maxSurgePercentage
          );

          return {
            symbol: data._id,
            name: data.tokenName,
            tokenId: data.tokenId,
            totalSurges: data.totalSurges,
            avgSurgePercentage: data.avgSurgePercentage,
            maxSurgePercentage: data.maxSurgePercentage,
            minSurgePercentage: data.minSurgePercentage,
            surgeCount: {
              up: data.upSurges,
              down: data.downSurges,
            },
            volatilityScore,
            lastPrice: data.lastPrice,
            lastMarketCap: data.lastMarketCap,
            network: data.network,
          };
        })
        .sort((a, b) => b.volatilityScore - a.volatilityScore)
        .slice(0, limit);

      // Fetch logos for tokens
      for (const token of volatileTokens) {
        const logo = await this.getTokenLogo(token.symbol, token.tokenId);
        if (logo) {
          token.logo = logo;
        }
      }

      logger.info(`✅ Top ${volatileTokens.length} most volatile tokens:`);
      volatileTokens.forEach((token, index) => {
        logger.info(
          `   ${index + 1}. ${token.symbol} - ${token.totalSurges} surges | Avg: ${token.avgSurgePercentage.toFixed(1)}% | Max: ${token.maxSurgePercentage.toFixed(1)}% | Score: ${token.volatilityScore.toFixed(0)}`
        );
      });

      return volatileTokens;
    } catch (error) {
      logger.error("Failed to fetch volatile tokens:", error);
      return [];
    }
  }

  /**
   * Generate tweet text for volatile tokens
   */
  public generateTweetText(
    tokens: VolatileToken[],
    period: { start: Date; end: Date }
  ): string {
    let tweetText = "🔥 Most Volatile Tokens This Week\n\n";
    tweetText += "Tokens with highest surge activity:\n\n";

    tokens.slice(0, 8).forEach((token, index) => {
      const surgeText =
        token.surgeCount.up > token.surgeCount.down
          ? `📈 ${token.surgeCount.up}↑ ${token.surgeCount.down}↓`
          : `📉 ${token.surgeCount.up}↑ ${token.surgeCount.down}↓`;

      tweetText += `${index + 1}. $${token.symbol} - ${token.totalSurges} surges ${surgeText}\n`;
      tweetText += `   Avg: ${token.avgSurgePercentage.toFixed(1)}% | Max: ${token.maxSurgePercentage.toFixed(1)}%\n`;
    });

    tweetText += "\n⚠️ High volatility = High risk. DYOR!";
    tweetText += "\n\n#Crypto #Volatility #Trading #DeFi";

    return tweetText;
  }

  /**
   * Generate branded chart image for volatile tokens
   */
  public async generateVolatileTokensChart(
    tokens: VolatileToken[],
    period: { start: Date; end: Date }
  ): Promise<string> {
    try {
      const canvas = createCanvas(1600, 1200);
      const ctx = canvas.getContext("2d");

      ctx.imageSmoothingEnabled = true;

      // Enhanced gradient background
      const gradient = ctx.createLinearGradient(0, 0, 0, 1200);
      gradient.addColorStop(0, "#0f0f23");
      gradient.addColorStop(0.5, "#1a1a2e");
      gradient.addColorStop(1, "#16213e");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 1600, 1200);

      // Add subtle pattern overlay
      this.drawPatternOverlay(ctx, 1600, 1200);

      // Enhanced header with glow effect
      this.drawGlowText(
        ctx,
        "Most Volatile Tokens This Week",
        800,
        80,
        "#ff4444",
        48,
        "bold"
      );

      ctx.fillStyle = "#a0a0a0";
      ctx.font = "24px Inter, Arial";
      ctx.textAlign = "center";
      ctx.fillText(
        `Highest Surge Activity • ${period.start.toLocaleDateString()} - ${period.end.toLocaleDateString()}`,
        800,
        125
      );

      // Add decorative elements
      this.drawDecorativeElements(ctx);

      // Enhanced token cards layout
      const cardWidth = 360;
      const cardHeight = 200; // Taller cards for more info
      const cols = 2;
      const gaps = 60;
      const totalCardsWidth = cols * cardWidth + (cols - 1) * gaps;
      const startX = (1600 - totalCardsWidth) / 2;
      const startY = 220;

      const maxRows = Math.ceil(tokens.length / cols);
      const totalCardsHeight = maxRows * cardHeight + (maxRows - 1) * gaps;
      const availableHeight = 1200 - startY - 150;

      let adjustedGaps = gaps;
      if (totalCardsHeight > availableHeight) {
        adjustedGaps = Math.max(
          30,
          (availableHeight - maxRows * cardHeight) / (maxRows - 1)
        );
      }

      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (!token) continue;

        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = startX + col * (cardWidth + adjustedGaps);
        const y = startY + row * (cardHeight + adjustedGaps);

        await this.drawVolatileTokenCard(
          ctx,
          token,
          x,
          y,
          cardWidth,
          cardHeight,
          i + 1
        );
      }

      // Enhanced footer
      this.drawEnhancedFooter(ctx);

      // Save image
      const timestamp = Date.now();
      const filename = `volatile_tokens_${timestamp}.png`;
      const outputPath = join(this.outputDir, filename);

      const buffer = canvas.toBuffer("image/png");
      writeFileSync(outputPath, buffer);

      logger.info(`✅ Generated volatile tokens chart: ${filename}`);
      return outputPath;
    } catch (error) {
      logger.error("Failed to generate volatile tokens chart:", error);
      throw error;
    }
  }

  /**
   * Draw individual volatile token card
   */
  private async drawVolatileTokenCard(
    ctx: CanvasRenderingContext2D,
    token: VolatileToken,
    x: number,
    y: number,
    width: number,
    height: number,
    rank: number
  ): Promise<void> {
    // Card shadow
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.3)";
    ctx.shadowBlur = 15;
    ctx.shadowOffsetY = 5;

    // Card gradient background with red tint for volatility
    const cardGradient = ctx.createLinearGradient(x, y, x, y + height);
    cardGradient.addColorStop(0, "#2e1e1e");
    cardGradient.addColorStop(1, "#3a2a2a");
    ctx.fillStyle = cardGradient;

    // Rounded rectangle
    this.drawRoundedRect(ctx, x, y, width, height, 12);
    ctx.fill();

    // Border with red glow for volatility
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255, 68, 68, 0.4)";
    ctx.lineWidth = 1;
    this.drawRoundedRect(ctx, x, y, width, height, 12);
    ctx.stroke();
    ctx.restore();

    // Rank indicator
    this.drawRankBadge(ctx, x + 15, y + 15, rank);

    // Logo
    const logoSize = 64;
    const logoX = x + 30;
    const logoY = y + 45;

    try {
      if (token.logo) {
        const logo = await loadImage(token.logo);
        ctx.save();
        ctx.beginPath();
        ctx.arc(
          logoX + logoSize / 2,
          logoY + logoSize / 2,
          logoSize / 2,
          0,
          2 * Math.PI
        );
        ctx.clip();
        ctx.drawImage(logo, logoX, logoY, logoSize, logoSize);
        ctx.restore();
      } else {
        throw new Error("No logo");
      }
    } catch (error) {
      // Fallback logo
      const fallbackGradient = ctx.createRadialGradient(
        logoX + logoSize / 2,
        logoY + logoSize / 2,
        0,
        logoX + logoSize / 2,
        logoY + logoSize / 2,
        logoSize / 2
      );
      fallbackGradient.addColorStop(0, "#ff4444");
      fallbackGradient.addColorStop(1, "#cc0000");

      ctx.fillStyle = fallbackGradient;
      ctx.beginPath();
      ctx.arc(
        logoX + logoSize / 2,
        logoY + logoSize / 2,
        logoSize / 2,
        0,
        2 * Math.PI
      );
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 16px Inter, Arial";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const text =
        token.symbol.length > 4
          ? token.symbol.substring(0, 4)
          : token.symbol;
      ctx.fillText(text, logoX + logoSize / 2, logoY + logoSize / 2);
    }

    // Token name
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 22px Inter, Arial";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const nameText =
      token.name.length > 12 ? token.name.substring(0, 12) + "..." : token.name;
    ctx.fillText(nameText, x + 110, y + 45);

    // Symbol
    ctx.fillStyle = "#a0a0a0";
    ctx.font = "18px Inter, Arial";
    ctx.fillText(`$${token.symbol}`, x + 110, y + 75);

    // Surge count with icons
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 20px Inter, Arial";
    ctx.fillText(`${token.totalSurges} Surges`, x + 30, y + 125);

    // Up/Down breakdown
    ctx.font = "16px Inter, Arial";
    ctx.fillStyle = "#00ff88";
    ctx.fillText(`+${token.surgeCount.up}`, x + 30, y + 150);
    ctx.fillStyle = "#ff4444";
    ctx.fillText(`-${token.surgeCount.down}`, x + 90, y + 150);

    // Average surge percentage
    ctx.fillStyle = "#888888";
    ctx.font = "14px Inter, Arial";
    ctx.fillText(`Avg: ${token.avgSurgePercentage.toFixed(1)}%`, x + 30, y + 175);

    // Max surge percentage - highlighted
    const maxText = `Max: ${token.maxSurgePercentage.toFixed(1)}%`;
    ctx.font = "bold 18px Inter, Arial";
    const maxWidth = ctx.measureText(maxText).width + 16;
    const maxHeight = 32;
    const maxX = x + width - maxWidth - 20;
    const maxY = y + 125;

    // Max surge background
    const maxGradient = ctx.createLinearGradient(maxX, maxY, maxX, maxY + maxHeight);
    maxGradient.addColorStop(0, "#ff444420");
    maxGradient.addColorStop(1, "#ff444410");
    ctx.fillStyle = maxGradient;
    this.drawRoundedRect(ctx, maxX, maxY, maxWidth, maxHeight, 12);
    ctx.fill();

    // Max surge text
    ctx.fillStyle = "#ff4444";
    ctx.font = "bold 18px Inter, Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(maxText, maxX + maxWidth / 2, maxY + maxHeight / 2);

    // Volatility score indicator
    ctx.fillStyle = "#ffa500";
    ctx.font = "12px Inter, Arial";
    ctx.textAlign = "left";
    ctx.fillText(
      `Volatility Score: ${token.volatilityScore.toFixed(0)}`,
      x + 30,
      y + height - 15
    );
  }

  /**
   * Draw pattern overlay
   */
  private drawPatternOverlay(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number
  ): void {
    ctx.save();
    ctx.globalAlpha = 0.05;
    ctx.fillStyle = "#ffffff";

    for (let x = 0; x < width; x += 40) {
      for (let y = 0; y < height; y += 40) {
        ctx.beginPath();
        ctx.arc(x, y, 1, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /**
   * Draw text with glow effect
   */
  private drawGlowText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    color: string,
    size: number,
    weight: string = "normal"
  ): void {
    ctx.save();
    ctx.font = `${weight} ${size}px Inter, Arial`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    ctx.shadowColor = color;
    ctx.shadowBlur = 20;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);

    ctx.shadowBlur = 0;
    ctx.fillStyle = "#ffffff";
    ctx.fillText(text, x, y);

    ctx.restore();
  }

  /**
   * Draw decorative elements
   */
  private drawDecorativeElements(ctx: CanvasRenderingContext2D): void {
    const leftX = 200;
    const leftGradient = ctx.createLinearGradient(leftX, 160, leftX, 220);
    leftGradient.addColorStop(0, "#ff4444");
    leftGradient.addColorStop(1, "transparent");
    ctx.fillStyle = leftGradient;
    ctx.fillRect(leftX, 160, 6, 80);

    const rightX = 1400;
    const rightGradient = ctx.createLinearGradient(rightX, 160, rightX, 220);
    rightGradient.addColorStop(0, "#ff8844");
    rightGradient.addColorStop(1, "transparent");
    ctx.fillStyle = rightGradient;
    ctx.fillRect(rightX - 6, 160, 6, 80);

    const topGradient = ctx.createLinearGradient(300, 150, 1300, 150);
    topGradient.addColorStop(0, "transparent");
    topGradient.addColorStop(0.5, "#ff4444");
    topGradient.addColorStop(1, "transparent");
    ctx.fillStyle = topGradient;
    ctx.fillRect(300, 150, 1000, 3);
  }

  /**
   * Draw enhanced footer
   */
  private drawEnhancedFooter(ctx: CanvasRenderingContext2D): void {
    const footerGradient = ctx.createLinearGradient(0, 1100, 0, 1200);
    footerGradient.addColorStop(0, "rgba(0, 0, 0, 0)");
    footerGradient.addColorStop(1, "rgba(0, 0, 0, 0.8)");
    ctx.fillStyle = footerGradient;
    ctx.fillRect(0, 1100, 1600, 100);

    ctx.save();
    ctx.font = "20px Inter, Arial";
    ctx.textAlign = "center";
    ctx.shadowColor = "#ff4444";
    ctx.shadowBlur = 15;
    ctx.fillStyle = "#888888";
    ctx.fillText(
      "ChainAlphaAI • Real-time volatility tracking",
      800,
      1140
    );

    ctx.shadowBlur = 8;
    ctx.fillStyle = "#ff4444";
    ctx.fillText("Follow @ChainAlphaAI for more alpha", 800, 1170);
    ctx.restore();
  }

  /**
   * Draw rounded rectangle
   */
  private drawRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  /**
   * Draw rank badge
   */
  private drawRankBadge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    rank: number
  ): void {
    const badgeSize = 32;

    const badgeGradient = ctx.createRadialGradient(
      x + badgeSize / 2,
      y + badgeSize / 2,
      0,
      x + badgeSize / 2,
      y + badgeSize / 2,
      badgeSize / 2
    );
    badgeGradient.addColorStop(0, "#ff4444");
    badgeGradient.addColorStop(1, "#cc0000");

    ctx.fillStyle = badgeGradient;
    ctx.beginPath();
    ctx.arc(x + badgeSize / 2, y + badgeSize / 2, badgeSize / 2, 0, 2 * Math.PI);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 16px Inter, Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(rank.toString(), x + badgeSize / 2, y + badgeSize / 2);
  }

  /**
   * Get token logo URL
   */
  private async getTokenLogo(
    symbol: string,
    tokenId?: string
  ): Promise<string | undefined> {
    // Reuse logo fetching logic from weeklyHotProjectsService
    // For simplicity, using CoinGecko static URLs
    const staticLogos: { [key: string]: string } = {
      BTC: "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png",
      ETH: "https://coin-images.coingecko.com/coins/images/279/large/ethereum.png",
      BNB: "https://coin-images.coingecko.com/coins/images/825/large/bnb-icon2_2x.png",
      SOL: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png",
      // Add more as needed
    };

    return staticLogos[symbol.toUpperCase()];
  }

  /**
   * Generate complete weekly volatile tokens post
   */
  public async generateWeeklyVolatileTokensPost(
    limit = 10,
    daysBack = 7
  ): Promise<WeeklyVolatileTokensResult> {
    try {
      logger.info("🔥 Generating weekly volatile tokens post...");

      const endDate = new Date();
      const startDate = subDays(endDate, daysBack);

      const tokens = await this.getWeeklyVolatileTokens(limit, daysBack);

      if (tokens.length === 0) {
        throw new Error("No volatile tokens found with required criteria");
      }

      const period = { start: startDate, end: endDate };
      const tweetText = this.generateTweetText(tokens, period);
      const imagePath = await this.generateVolatileTokensChart(tokens, period);

      logger.info("📝 Generated tweet text:");
      logger.info("─".repeat(60));
      console.log(tweetText);
      logger.info("─".repeat(60));

      logger.info("✅ Weekly volatile tokens post generated successfully");

      return {
        tokens,
        imagePath,
        tweetText,
        period,
      };
    } catch (error) {
      logger.error("Failed to generate weekly volatile tokens post:", error);
      throw error;
    }
  }
}

// Singleton instance
export const weeklyVolatileTokensService = new WeeklyVolatileTokensService();

