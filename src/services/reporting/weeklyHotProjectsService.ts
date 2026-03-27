import { createCanvas, registerFont, CanvasRenderingContext2D, loadImage } from "canvas";
import { writeFileSync, mkdirSync, existsSync } from "fs";
import { join } from "path";
import { logger } from "../../utils/logger";
import { getChartsDir } from "../../utils/paths";
import { enhancedPriceFetcher } from "../market-data/enhancedPriceFetcher";
import { PriceData } from "../../types";
import fetch from "node-fetch";

export interface HotProject {
  name: string;
  symbol: string;
  price: number;
  marketCap: number;
  change7d: number;
  logo?: string | undefined;
  twitterHandle?: string | undefined;
}

export interface WeeklyHotProjectsResult {
  projects: HotProject[];
  imagePath: string;
  tweetText: string;
}

export class WeeklyHotProjectsService {
  private readonly outputDir = getChartsDir();
  private readonly minMarketCap = 1_000_000_000; // $1B minimum market cap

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
      logger.warn("Could not register Inter fonts for hot projects chart:", error);
    }
  }

  /**
   * Get weekly hot projects with 7-day gains and market cap > $1B
   */
  public async getWeeklyHotProjects(limit = 8): Promise<HotProject[]> {
    try {
      logger.info("🔥 Fetching weekly hot projects...");

      // Fetch comprehensive token data including established tokens
      const result = await enhancedPriceFetcher.getEnhancedTokenData({
        includeTrending: true,
        includeNew: true,
        includeMemecoins: true,
        networks: [
          "solana",
          "eth",
          "base",
          "arbitrum",
          "polygon_pos",
          "bsc",
          "avax",
          "optimism",
        ],
        maxTokensPerNetwork: 70,
        marketCapRange: {
          min: 10_000_000, // Minimum $10M market cap
        },
      });
      const tokens = result.tokens;

      // Filter by market cap and 7-day gains
      const filteredTokens = tokens
        .filter((token) => {
          return (
            token.market_cap >= this.minMarketCap &&
            token.price_change_7d &&
            token.price_change_7d > 0 &&
            token.name &&
            token.symbol &&
            token.current_price
          );
        })
        .sort((a, b) => (b.price_change_7d || 0) - (a.price_change_7d || 0))
        .slice(0, limit);

      const hotProjects: HotProject[] = [];

      for (const token of filteredTokens) {
        // Try to get Twitter handle and logo
        const twitterHandle = await this.getTwitterHandle(token.symbol);
        const logoUrl = await this.getTokenLogo(
          token.symbol,
          token.name,
          token.id
        );

        const hotProject: HotProject = {
          name: token.name,
          symbol: token.symbol,
          price: token.current_price,
          marketCap: token.market_cap,
          change7d: token.price_change_7d || 0,
        };

        if (logoUrl) {
          hotProject.logo = logoUrl;
        }

        if (twitterHandle) {
          hotProject.twitterHandle = twitterHandle;
        }

        hotProjects.push(hotProject);
      }

      logger.info(`✅ Found ${hotProjects.length} hot projects`);

      // Log project details
      logger.info("📊 Hot projects details:");
      hotProjects.forEach((project, index) => {
        logger.info(
          `   ${index + 1}. ${project.symbol} (${project.name}) - +${project.change7d.toFixed(1)}% | $${(project.marketCap / 1_000_000_000).toFixed(1)}B`
        );
      });

      return hotProjects;
    } catch (error) {
      logger.error("Failed to fetch weekly hot projects:", error);
      return [];
    }
  }

  /**
   * Generate tweet text for hot projects
   */
  public generateTweetText(projects: HotProject[]): string {
    let tweetText = "This Week's Hottest Web3 Projects by 7D Gains\n\n";

    projects.forEach((project) => {
      const twitterMention = project.twitterHandle
        ? `@${project.twitterHandle}`
        : project.name;
      tweetText += `▫️ ${twitterMention} - ${project.change7d.toFixed(1)}%\n`;
    });

    tweetText += "\n⚠️ Automated alert based on data. DYOR!";
    tweetText += "\n\n#Web3 #Crypto #Gains #DeFi";

    return tweetText;
  }

  /**
   * Generate branded chart image with project logos and data
   */
  public async generateHotProjectsChart(
    projects: HotProject[]
  ): Promise<string> {
    try {
      // Higher resolution for better quality
      const canvas = createCanvas(1600, 1200);
      const ctx = canvas.getContext("2d");

      // Enable high-quality rendering
      ctx.imageSmoothingEnabled = true;

      // Enhanced gradient background - updated for new canvas size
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
        "This Week's Hottest Web3 Projects",
        800, // Center for 1600px width
        80,
        "#00ff88",
        48, // Larger font for higher resolution
        "bold"
      );

      ctx.fillStyle = "#a0a0a0";
      ctx.font = "24px Inter, Arial";
      ctx.textAlign = "center";
      ctx.fillText("By 7-Day Gains • Market Cap > $1B", 800, 125);

      // Add decorative elements
      this.drawDecorativeElements(ctx);

      // Enhanced project cards layout - properly centered with optimal spacing
      const cardWidth = 360;
      const cardHeight = 180;
      const cols = 2;
      const gaps = 60; // Increased gap for better separation
      const totalCardsWidth = cols * cardWidth + (cols - 1) * gaps;
      const startX = (1600 - totalCardsWidth) / 2; // Center horizontally
      const startY = 220; // Start a bit lower for better balance

      // Calculate optimal rows and ensure we don't exceed canvas height
      const maxRows = Math.ceil(projects.length / cols);
      const totalCardsHeight = maxRows * cardHeight + (maxRows - 1) * gaps;
      const availableHeight = 1200 - startY - 150; // Leave space for footer

      // Adjust gaps if needed to fit all cards
      let adjustedGaps = gaps;
      if (totalCardsHeight > availableHeight) {
        adjustedGaps = Math.max(
          30,
          (availableHeight - maxRows * cardHeight) / (maxRows - 1)
        );
      }

      for (let i = 0; i < projects.length; i++) {
        const project = projects[i];
        if (!project) continue;

        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = startX + col * (cardWidth + adjustedGaps);
        const y = startY + row * (cardHeight + adjustedGaps);

        await this.drawEnhancedProjectCard(
          ctx,
          project,
          x,
          y,
          cardWidth,
          cardHeight,
          i + 1
        );
      }

      // Enhanced footer with gradient
      this.drawEnhancedFooter(ctx);

      // Save image
      const timestamp = Date.now();
      const filename = `weekly_hot_projects_${timestamp}.png`;
      const outputPath = join(this.outputDir, filename);

      const buffer = canvas.toBuffer("image/png");
      writeFileSync(outputPath, buffer);

      logger.info(`✅ Generated enhanced hot projects chart: ${filename}`);
      return outputPath;
    } catch (error) {
      logger.error("Failed to generate hot projects chart:", error);
      throw error;
    }
  }

  /**
   * Draw subtle pattern overlay
   */
  private drawPatternOverlay(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number
  ): void {
    ctx.save();
    ctx.globalAlpha = 0.05;
    ctx.fillStyle = "#ffffff";

    // Create dot pattern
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

    // Glow effect
    ctx.shadowColor = color;
    ctx.shadowBlur = 20;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);

    // Main text
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#ffffff";
    ctx.fillText(text, x, y);

    ctx.restore();
  }

  /**
   * Draw decorative elements
   */
  private drawDecorativeElements(ctx: CanvasRenderingContext2D): void {
    // Left accent line - positioned relative to content
    const leftX = 200;
    const leftGradient = ctx.createLinearGradient(leftX, 160, leftX, 220);
    leftGradient.addColorStop(0, "#00ff88");
    leftGradient.addColorStop(1, "transparent");
    ctx.fillStyle = leftGradient;
    ctx.fillRect(leftX, 160, 6, 80);

    // Right accent line - positioned relative to content
    const rightX = 1400;
    const rightGradient = ctx.createLinearGradient(rightX, 160, rightX, 220);
    rightGradient.addColorStop(0, "#6366f1");
    rightGradient.addColorStop(1, "transparent");
    ctx.fillStyle = rightGradient;
    ctx.fillRect(rightX - 6, 160, 6, 80);

    // Top border accent - properly centered
    const topGradient = ctx.createLinearGradient(300, 150, 1300, 150);
    topGradient.addColorStop(0, "transparent");
    topGradient.addColorStop(0.5, "#00ff88");
    topGradient.addColorStop(1, "transparent");
    ctx.fillStyle = topGradient;
    ctx.fillRect(300, 150, 1000, 3);
  }

  /**
   * Draw enhanced footer
   */
  private drawEnhancedFooter(ctx: CanvasRenderingContext2D): void {
    // Footer background
    const footerGradient = ctx.createLinearGradient(0, 1100, 0, 1200);
    footerGradient.addColorStop(0, "rgba(0, 0, 0, 0)");
    footerGradient.addColorStop(1, "rgba(0, 0, 0, 0.8)");
    ctx.fillStyle = footerGradient;
    ctx.fillRect(0, 1100, 1600, 100);

    // Brand text with subtle glow
    ctx.save();
    ctx.font = "20px Inter, Arial";
    ctx.textAlign = "center";
    ctx.shadowColor = "#00ff88";
    ctx.shadowBlur = 15;
    ctx.fillStyle = "#888888";
    ctx.fillText("ChainAlphaAI • Real-time onchain Alpha detection", 800, 1140);

    ctx.shadowBlur = 8;
    ctx.fillStyle = "#00ff88";
    ctx.fillText("Follow @ChainAlphaAI for more alpha", 800, 1170);
    ctx.restore();
  }

  /**
   * Draw enhanced individual project card with modern UI
   */
  private async drawEnhancedProjectCard(
    ctx: CanvasRenderingContext2D,
    project: HotProject,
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

    // Card gradient background
    const cardGradient = ctx.createLinearGradient(x, y, x, y + height);
    cardGradient.addColorStop(0, "#1e1e2e");
    cardGradient.addColorStop(1, "#2a2a3a");
    ctx.fillStyle = cardGradient;

    // Rounded rectangle
    this.drawRoundedRect(ctx, x, y, width, height, 12);
    ctx.fill();

    // Border with subtle glow
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(99, 102, 241, 0.3)";
    ctx.lineWidth = 1;
    this.drawRoundedRect(ctx, x, y, width, height, 12);
    ctx.stroke();
    ctx.restore();

    // Rank indicator
    this.drawRankBadge(ctx, x + 15, y + 15, rank);

    // Logo with enhanced fallback - larger for better resolution
    const logoSize = 64;
    const logoX = x + 30;
    const logoY = y + 45;

    try {
      if (project.logo && project.logo.startsWith("data:")) {
        // Use generated fallback logo
        const img = await loadImage(project.logo);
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
        ctx.drawImage(img, logoX, logoY, logoSize, logoSize);
        ctx.restore();
      } else if (project.logo) {
        // Try to load external logo
        const logo = await loadImage(project.logo);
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
        throw new Error("No logo available");
      }
    } catch (error) {
      // Enhanced fallback with gradient
      const fallbackGradient = ctx.createRadialGradient(
        logoX + logoSize / 2,
        logoY + logoSize / 2,
        0,
        logoX + logoSize / 2,
        logoY + logoSize / 2,
        logoSize / 2
      );
      fallbackGradient.addColorStop(0, "#6366f1");
      fallbackGradient.addColorStop(1, "#4338ca");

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

      // Symbol text
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 16px Inter, Arial";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const text =
        project.symbol.length > 4
          ? project.symbol.substring(0, 4)
          : project.symbol;
      ctx.fillText(text, logoX + logoSize / 2, logoY + logoSize / 2);
    }

    // Project name with better typography - larger fonts for higher resolution
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 22px Inter, Arial";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const nameText =
      project.name.length > 14
        ? project.name.substring(0, 14) + "..."
        : project.name;
    ctx.fillText(nameText, x + 110, y + 45);

    // Symbol with subtle styling
    ctx.fillStyle = "#a0a0a0";
    ctx.font = "18px Inter, Arial";
    ctx.fillText(`$${project.symbol}`, x + 110, y + 75);

    // Price with better formatting
    ctx.fillStyle = "#ffffff";
    ctx.font = "20px Inter, Arial";
    const priceText =
      project.price < 1
        ? `$${project.price.toFixed(6)}`
        : project.price < 100
          ? `$${project.price.toFixed(4)}`
          : `$${project.price.toFixed(2)}`;
    ctx.fillText(priceText, x + 30, y + 125);

    // Market cap
    ctx.fillStyle = "#888888";
    ctx.font = "16px Inter, Arial";
    const mcapText = `MCap: $${(project.marketCap / 1_000_000_000).toFixed(
      1
    )}B`;
    ctx.fillText(mcapText, x + 30, y + 150);

    // 7D change with enhanced styling
    const changeColor = project.change7d >= 0 ? "#00ff88" : "#ff4444";
    const changeText = `+${project.change7d.toFixed(1)}%`;

    // Change background - larger for better resolution
    ctx.font = "bold 20px Inter, Arial";
    const changeWidth = ctx.measureText(changeText).width + 20;
    const changeHeight = 36;
    const changeX = x + width - changeWidth - 20;
    const changeY = y + 115;

    const changeGradient = ctx.createLinearGradient(
      changeX,
      changeY,
      changeX,
      changeY + changeHeight
    );
    changeGradient.addColorStop(0, changeColor + "20");
    changeGradient.addColorStop(1, changeColor + "10");
    ctx.fillStyle = changeGradient;
    this.drawRoundedRect(ctx, changeX, changeY, changeWidth, changeHeight, 14);
    ctx.fill();

    // Change text
    ctx.fillStyle = changeColor;
    ctx.font = "bold 20px Inter, Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      changeText,
      changeX + changeWidth / 2,
      changeY + changeHeight / 2
    );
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
    const badgeSize = 32; // Larger for better resolution

    // Badge background
    const badgeGradient = ctx.createRadialGradient(
      x + badgeSize / 2,
      y + badgeSize / 2,
      0,
      x + badgeSize / 2,
      y + badgeSize / 2,
      badgeSize / 2
    );
    badgeGradient.addColorStop(0, "#ffd700");
    badgeGradient.addColorStop(1, "#ffa500");

    ctx.fillStyle = badgeGradient;
    ctx.beginPath();
    ctx.arc(
      x + badgeSize / 2,
      y + badgeSize / 2,
      badgeSize / 2,
      0,
      2 * Math.PI
    );
    ctx.fill();

    // Badge text
    ctx.fillStyle = "#000000";
    ctx.font = "bold 16px Inter, Arial"; // Larger font
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(rank.toString(), x + badgeSize / 2, y + badgeSize / 2);
  }

  /**
   * Get Twitter handle for a token (simplified mapping)
   */
  private async getTwitterHandle(symbol: string): Promise<string | undefined> {
    // Static mapping for well-known projects
    const twitterMapping: { [key: string]: string } = {
      BIO: "bioprotocol",
      DOLOMITE: "Dolomite_io",
      LDO: "lidofinance",
      XPR: "XPRNetwork",
      PENDLE: "pendle_fi",
      ENA: "ethena_labs",
      LINK: "chainlink",
      ZRO: "LayerZero_Core",
      UNI: "Uniswap",
      AAVE: "AaveAave",
      COMP: "compoundfinance",
      MKR: "MakerDAO",
      SNX: "synthetix_io",
      YFI: "yearnfinance",
      SUSHI: "SushiSwap",
      CRV: "CurveFinance",
      BAL: "BalancerLabs",
      "1INCH": "1inch",
    };

    return twitterMapping[symbol.toUpperCase()];
  }

  /**
   * Get token logo URL with multiple fallback sources
   */
  private async getTokenLogo(
    symbol: string,
    name?: string,
    tokenId?: string
  ): Promise<string | undefined> {
    const symbolLower = symbol.toLowerCase();
    const nameLower = name?.toLowerCase() || "";

    // Define multiple logo sources in priority order
    const logoSources = [
      // Use token ID directly if it looks like a CoinGecko ID
      async () => {
        if (tokenId && !tokenId.includes("_") && tokenId.length > 3) {
          try {
            const response = await fetch(
              `https://api.coingecko.com/api/v3/coins/${tokenId}`
            );
            if (response.ok) {
              const data = await response.json();
              const logoUrl =
                data?.image?.large || data?.image?.small || data?.image?.thumb;
              if (logoUrl) {
                logger.info(
                  `✅ Logo found via token ID for ${symbol}: ${logoUrl}`
                );
                return logoUrl;
              }
            }
          } catch (error) {
            // Continue to next source
          }
        }
        return null;
      },

      // CoinGecko API with known coin ID mapping
      async () => {
        try {
          const coinId = this.getCoinGeckoId(symbol);
          const response = await fetch(
            `https://api.coingecko.com/api/v3/coins/${coinId}`
          );
          if (response.ok) {
            const data = await response.json();
            const logoUrl =
              data?.image?.large || data?.image?.small || data?.image?.thumb;
            if (logoUrl) {
              logger.info(
                `✅ Logo found via CoinGecko ID for ${symbol}: ${logoUrl}`
              );
              return logoUrl;
            }
          }
        } catch (error) {
          // Continue to next source
        }
        return null;
      },

      // CoinGecko search API - search by symbol first
      async () => {
        try {
          const searchResponse = await fetch(
            `https://api.coingecko.com/api/v3/search?query=${symbol}`
          );
          if (searchResponse.ok) {
            const searchData = await searchResponse.json();
            // Look for exact symbol match first
            let coin = searchData.coins?.find(
              (c: any) => c.symbol?.toLowerCase() === symbolLower
            );

            // If no exact match, try partial name match
            if (!coin && name) {
              coin = searchData.coins?.find(
                (c: any) =>
                  c.name?.toLowerCase().includes(nameLower) ||
                  nameLower.includes(c.name?.toLowerCase())
              );
            }

            if (coin?.large || coin?.thumb) {
              const logoUrl = coin.large || coin.thumb;
              logger.info(
                `✅ Logo found via CoinGecko search for ${symbol}: ${logoUrl}`
              );
              return logoUrl;
            }
          }
        } catch (error) {
          // Continue to next source
        }
        return null;
      },

      // CoinGecko search by name if available
      async () => {
        if (!name) return null;
        try {
          const searchResponse = await fetch(
            `https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(name)}`
          );
          if (searchResponse.ok) {
            const searchData = await searchResponse.json();
            const coin = searchData.coins?.find(
              (c: any) =>
                c.symbol?.toLowerCase() === symbolLower ||
                c.name?.toLowerCase() === nameLower
            );
            if (coin?.large || coin?.thumb) {
              const logoUrl = coin.large || coin.thumb;
              logger.info(
                `✅ Logo found via name search for ${symbol}: ${logoUrl}`
              );
              return logoUrl;
            }
          }
        } catch (error) {
          // Continue to next source
        }
        return null;
      },

      // Static mapping for major tokens (most reliable)
      () => {
        const logoUrl = this.getStaticLogoUrl(symbol);
        if (logoUrl) {
          logger.info(
            `✅ Logo found via static mapping for ${symbol}: ${logoUrl}`
          );
        }
        return logoUrl;
      },

      // CryptoLogos.cc - multiple formats
      () =>
        `https://cryptologos.cc/logos/${symbolLower}-${symbolLower}-logo.png`,
      () => `https://cryptologos.cc/logos/${symbolLower}-logo.png`,
      () =>
        `https://cryptologos.cc/logos/${nameLower?.replace(/\s+/g, "-")}-logo.png`,

      // GitHub crypto icons
      () =>
        `https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/32/color/${symbolLower}.png`,
      () =>
        `https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/64/color/${symbolLower}.png`,

      // Token icons from popular projects
      () => `https://tokens.1inch.io/${this.getTokenAddress(symbol)}.png`,

      // CoinMarketCap style
      () =>
        `https://s2.coinmarketcap.com/static/img/coins/64x64/${this.getCMCId(symbol)}.png`,
    ];

    // Try each source until we find a working one
    for (const source of logoSources) {
      try {
        const logoUrl = await source();
        if (logoUrl && (await this.validateImageUrl(logoUrl))) {
          return logoUrl;
        }
      } catch (error) {
        continue; // Try next source
      }
    }

    logger.warn(`⚠️ No valid logo found for ${symbol}, using fallback`);
    return this.generateFallbackLogo(symbol);
  }

  /**
   * Validate that an image URL is accessible
   */
  private async validateImageUrl(url: string): Promise<boolean> {
    try {
      const response = await fetch(url, {
        method: "HEAD",
        headers: {
          "User-Agent": "ChainAlphaAI/1.0",
        },
      });
      const contentType = response.headers.get("content-type");
      return response.ok && contentType
        ? contentType.startsWith("image/")
        : false;
    } catch (error) {
      return false;
    }
  }

  /**
   * Get CoinGecko ID for known tokens
   */
  private getCoinGeckoId(symbol: string): string {
    const coinIds: { [key: string]: string } = {
      // Major cryptocurrencies
      BTC: "bitcoin",
      ETH: "ethereum",
      BNB: "binancecoin",
      SOL: "solana",
      ADA: "cardano",
      AVAX: "avalanche-2",
      DOT: "polkadot",
      MATIC: "matic-network",
      LTC: "litecoin",

      // DeFi tokens
      LINK: "chainlink",
      UNI: "uniswap",
      AAVE: "aave",
      COMP: "compound-governance-token",
      MKR: "maker",
      SNX: "havven",
      YFI: "yearn-finance",
      SUSHI: "sushi",
      CRV: "curve-dao-token",
      BAL: "balancer",
      LDO: "lido-dao",
      "1INCH": "1inch",

      // Layer 2 & Scaling
      OP: "optimism",
      ARB: "arbitrum",
      STRK: "starknet",
      IMX: "immutable-x",

      // Popular newer tokens
      ENA: "ethena",
      PENGU: "pudgy-penguins",
      WLD: "worldcoin-wld",
      PUMP: "pump-fun",
      HYPE: "hyperliquid",
      MYX: "myx-finance",
      DOLOMITE: "dolomite",
      PENDLE: "pendle",
      ZRO: "layerzero",

      // Exchange tokens
      OKB: "okb",
      FTT: "ftx-token",
      LEO: "leo-token",
      BGB: "bitget-token",
      GT: "gatechain-token",

      // Stablecoins
      USDT: "tether",
      USDC: "usd-coin",
      DAI: "dai",
      BUSD: "binance-usd",
      USDD: "usdd",
      TUSD: "true-usd",
      FRAX: "frax",

      // Memecoins
      DOGE: "dogecoin",
      SHIB: "shiba-inu",
      PEPE: "pepe",
      FLOKI: "floki",
      BONK: "bonk",
      WIF: "dogwifcoin",
      BRETT: "brett",
      POPCAT: "popcat",
      MEW: "cat-in-a-dogs-world",
      BANANA: "banana-gun",

      // Gaming & NFT
      AXS: "axie-infinity",
      SAND: "the-sandbox",
      MANA: "decentraland",
      ENJ: "enjincoin",
      GALA: "gala",
      CHZ: "chiliz",
      FLOW: "flow",

      // AI & Data
      FET: "fetch-ai",
      OCEAN: "ocean-protocol",
      GRT: "the-graph",
      RNDR: "render-token",
      TAO: "bittensor",

      // Privacy
      XMR: "monero",
      ZEC: "zcash",
      DASH: "dash",

      // Other popular tokens
      ALGO: "algorand",
      XTZ: "tezos",
      ATOM: "cosmos",
      FTM: "fantom",
      NEAR: "near",
      ICP: "internet-computer",
      VET: "vechain",
      HBAR: "hedera-hashgraph",
      EOS: "eos",
      XLM: "stellar",
      TRX: "tron",
      FIL: "filecoin",
      THETA: "theta-token",
      ETC: "ethereum-classic",
      BSV: "bitcoin-sv",
      NEO: "neo",
      WAVES: "waves",
      DCR: "decred",
      OMG: "omisego",
      BAT: "basic-attention-token",
      ZRX: "0x",
      REP: "augur",
      GNT: "golem-network-tokens",
      KNC: "kyber-network-crystal",
      LOOM: "loom-network-new",
      REN: "republic-protocol",
      LRC: "loopring",
      BNT: "bancor",
      CVC: "civic",
      STORJ: "storj",
      FUN: "funfair",
      POWR: "power-ledger",
      REQ: "request-network",
      MTL: "metal",
      SALT: "salt",
      RCN: "ripio-credit-network",
      ICN: "iconomi",
      WGR: "wagerr",
      MLN: "enzyme",
      TKN: "tokencard",
      RHOC: "rchain",
      NULS: "nuls",
      RDN: "raiden-network-token",
      PIVX: "pivx",
      ARK: "ark",
      KMD: "komodo",
      LSK: "lisk",
      BTS: "bitshares",
      SC: "siacoin",
      ARDR: "ardor",
      XEM: "nem",
      STRAT: "stratis",
      LBC: "lbry-credits",
      GAME: "gamecredits",
      EXP: "expanse",
      FCT: "factom",
      CLOAK: "cloakcoin",
      SYS: "syscoin",
      NXT: "nxt",
      VRC: "vericoin",
      VTC: "vertcoin",
      BLK: "blackcoin",
      CURE: "curecoin",
      XC: "xcurrency",
      NMC: "namecoin",
      BC: "blackcoin",
      PPC: "peercoin",
      NVC: "novacoin",
      TRC: "terracoin",
      FTC: "feathercoin",
      WDC: "worldcoin",
      MEC: "megacoin",
      DGC: "digitalcoin",
      CNC: "chinacoin",
      WETH: "weth",
      AERO: "aerodrome-finance",
    };

    return coinIds[symbol.toUpperCase()] || symbol.toLowerCase();
  }

  /**
   * Get CoinMarketCap ID for known tokens
   */
  private getCMCId(symbol: string): string {
    const cmcIds: { [key: string]: string } = {
      BTC: "1",
      ETH: "1027",
      BNB: "1839",
      ADA: "2010",
      DOT: "6636",
      LINK: "1975",
      UNI: "7083",
      AAVE: "7278",
      COMP: "5692",
      MKR: "1518",
      SNX: "2586",
      YFI: "5864",
      SUSHI: "6758",
      CRV: "6538",
      BAL: "5728",
      LDO: "8000", // Approximate
    };
    return cmcIds[symbol.toUpperCase()] || "1"; // Default to BTC
  }

  /**
   * Get token contract address for known tokens
   */
  private getTokenAddress(symbol: string): string {
    const addresses: { [key: string]: string } = {
      USDC: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      USDT: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
      UNI: "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984",
      LINK: "0x514910771AF9Ca656af840dff83E8264EcF986CA",
      AAVE: "0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9",
    };
    return (
      addresses[symbol.toUpperCase()] ||
      "0x0000000000000000000000000000000000000000"
    );
  }

  /**
   * Get static logo URL for major projects
   */
  private getStaticLogoUrl(symbol: string): string | null {
    const staticLogos: { [key: string]: string } = {
      // Major cryptocurrencies
      BTC: "https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png",
      ETH: "https://coin-images.coingecko.com/coins/images/279/large/ethereum.png",
      BNB: "https://coin-images.coingecko.com/coins/images/825/large/bnb-icon2_2x.png",
      SOL: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png",
      ADA: "https://coin-images.coingecko.com/coins/images/975/large/cardano.png",
      AVAX: "https://coin-images.coingecko.com/coins/images/12559/large/Avalanche_Circle_RedWhite_Trans.png",
      DOT: "https://coin-images.coingecko.com/coins/images/12171/large/polkadot.png",
      MATIC:
        "https://coin-images.coingecko.com/coins/images/4713/large/matic-token-icon.png",

      // DeFi tokens
      LINK: "https://coin-images.coingecko.com/coins/images/877/large/chainlink-new-logo.png",
      UNI: "https://coin-images.coingecko.com/coins/images/12504/large/uniswap-uni.png",
      AAVE: "https://coin-images.coingecko.com/coins/images/12645/large/AAVE.png",
      COMP: "https://coin-images.coingecko.com/coins/images/10775/large/COMP.png",
      MKR: "https://coin-images.coingecko.com/coins/images/1364/large/Mark_Maker.png",
      SNX: "https://coin-images.coingecko.com/coins/images/3406/large/SNX.png",
      YFI: "https://coin-images.coingecko.com/coins/images/11849/large/yfi-192x192.png",
      SUSHI:
        "https://coin-images.coingecko.com/coins/images/12271/large/512x512_Logo_no_chop.png",
      CRV: "https://coin-images.coingecko.com/coins/images/12124/large/Curve.png",
      BAL: "https://coin-images.coingecko.com/coins/images/11683/large/Balancer.png",
      LDO: "https://coin-images.coingecko.com/coins/images/13573/large/Lido_DAO.png",

      // Layer 2 & Scaling
      OP: "https://coin-images.coingecko.com/coins/images/25244/large/Optimism.png",
      ARB: "https://coin-images.coingecko.com/coins/images/16547/large/photo_2023-03-29_21.47.00.jpeg",

      // Popular newer tokens
      ENA: "https://coin-images.coingecko.com/coins/images/36530/large/ethena.png",
      PENGU:
        "https://coin-images.coingecko.com/coins/images/31629/large/pudgy-penguins.png",
      WLD: "https://coin-images.coingecko.com/coins/images/31069/large/worldcoin.jpeg",
      PUMP: "https://coin-images.coingecko.com/coins/images/50330/large/pump-fun-logo.png",
      HYPE: "https://coin-images.coingecko.com/coins/images/31499/large/hype-logo.png",

      // Exchange tokens
      OKB: "https://coin-images.coingecko.com/coins/images/4463/large/WeChat_Image_20220118095654.png",
      FTT: "https://coin-images.coingecko.com/coins/images/9026/large/F.png",
      LEO: "https://coin-images.coingecko.com/coins/images/8418/large/leo-token.png",

      // Stablecoins
      USDT: "https://coin-images.coingecko.com/coins/images/325/large/Tether.png",
      USDC: "https://coin-images.coingecko.com/coins/images/6319/large/USD_Coin_icon.png",
      DAI: "https://coin-images.coingecko.com/coins/images/9956/large/4943.png",
      BUSD: "https://coin-images.coingecko.com/coins/images/9576/large/BUSD.png",

      // Memecoins
      DOGE: "https://coin-images.coingecko.com/coins/images/5/large/dogecoin.png",
      SHIB: "https://coin-images.coingecko.com/coins/images/11939/large/shiba.png",
      PEPE: "https://coin-images.coingecko.com/coins/images/29850/large/pepe-token.jpeg",
      FLOKI:
        "https://coin-images.coingecko.com/coins/images/16746/large/PNG_image.png",
      BONK: "https://coin-images.coingecko.com/coins/images/28600/large/bonk.jpg",
      WIF: "https://coin-images.coingecko.com/coins/images/33767/large/dogwifhat.jpg",

      // Gaming & NFT
      AXS: "https://coin-images.coingecko.com/coins/images/13029/large/axie_infinity_logo.png",
      SAND: "https://coin-images.coingecko.com/coins/images/12129/large/sandbox_logo.jpg",
      MANA: "https://coin-images.coingecko.com/coins/images/878/large/decentraland-mana.png",
      ENJ: "https://coin-images.coingecko.com/coins/images/1102/large/enjin-coin-logo.png",

      // AI & Data
      FET: "https://coin-images.coingecko.com/coins/images/5681/large/Fetch.jpg",
      OCEAN:
        "https://coin-images.coingecko.com/coins/images/3687/large/ocean-protocol-logo.jpg",
      GRT: "https://coin-images.coingecko.com/coins/images/13397/large/Graph_Token.png",

      // Privacy
      XMR: "https://coin-images.coingecko.com/coins/images/69/large/monero_logo.png",
      ZEC: "https://coin-images.coingecko.com/coins/images/486/large/circle-zcash-color.png",
    };
    return staticLogos[symbol.toUpperCase()] || null;
  }

  /**
   * Generate a fallback logo with the token symbol
   */
  private generateFallbackLogo(symbol: string): string {
    // Return a data URI with a simple text-based logo
    const size = 64;
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext("2d");

    // Background circle
    ctx.fillStyle = "#6366f1"; // Indigo color
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 2, 0, 2 * Math.PI);
    ctx.fill();

    // Symbol text
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 16px Arial";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const text = symbol.length > 4 ? symbol.substring(0, 4) : symbol;
    ctx.fillText(text, size / 2, size / 2);

    return canvas.toDataURL();
  }

  /**
   * Generate complete weekly hot projects post
   */
  public async generateWeeklyHotProjectsPost(): Promise<WeeklyHotProjectsResult> {
    try {
      logger.info("🔥 Generating weekly hot projects post...");

      const projects = await this.getWeeklyHotProjects(8);

      if (projects.length === 0) {
        throw new Error("No hot projects found with required criteria");
      }

      const tweetText = this.generateTweetText(projects);
      const imagePath = await this.generateHotProjectsChart(projects);

      // Log the generated tweet text
      logger.info("📝 Generated tweet text:");
      logger.info("─".repeat(60));
      console.log(tweetText);
      logger.info("─".repeat(60));

      logger.info("✅ Weekly hot projects post generated successfully");

      return {
        projects,
        imagePath,
        tweetText,
      };
    } catch (error) {
      logger.error("Failed to generate weekly hot projects post:", error);
      throw error;
    }
  }
}

// Singleton instance
export const weeklyHotProjectsService = new WeeklyHotProjectsService();
