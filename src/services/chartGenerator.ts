import { createCanvas, CanvasRenderingContext2D, loadImage } from "canvas";
import { writeFileSync, mkdirSync, existsSync } from "fs";
import { join } from "path";
import { geckoTerminalAPI } from "./geckoTerminalApi";
import { logger } from "../utils/logger";
import fetch from "node-fetch";

export interface ChartData {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ChartOptions {
  width?: number;
  height?: number;
  timeframe?: "minute" | "hour" | "day";
  periods?: number;
  showVolume?: boolean;
  title?: string;
  subtitle?: string;
  watermark?: string;
}

export interface ChartResult {
  imagePath: string;
  filename: string;
  chartData: ChartData[];
  priceChange: number;
  priceChangePercent: number;
  highestPrice: number;
  lowestPrice: number;
  totalVolume: number;
}

export class ChartGenerator {
  private readonly outputDir = "charts";
  private readonly defaultOptions: Required<ChartOptions> = {
    width: 800,
    height: 600,
    timeframe: "hour",
    periods: 24,
    showVolume: true,
    title: "",
    subtitle: "",
    watermark: "ChainAlphaAI • Real-time onchain Alpha detection",
  };

  constructor() {
    // Ensure charts directory exists
    if (!existsSync(this.outputDir)) {
      mkdirSync(this.outputDir, { recursive: true });
    }
  }

  /**
   * Generate a price chart for a specific token/pool
   */
  public async generateTokenChart(
    network: string,
    poolAddress: string,
    symbol: string,
    options: ChartOptions = {}
  ): Promise<ChartResult | null> {
    try {
      const config = { ...this.defaultOptions, ...options };

      logger.info(`Generating chart for ${symbol} on ${network}...`);

      // Fetch OHLCV data
      const ohlcvData = await geckoTerminalAPI.getPoolOHLCV(
        network,
        poolAddress,
        config.timeframe,
        1, // aggregate
        undefined, // beforeTimestamp
        config.periods,
        "usd"
      );

      if (!ohlcvData || ohlcvData.length === 0) {
        logger.warn(`No OHLCV data available for ${symbol}`);
        return null;
      }

      // Convert to ChartData format
      const chartData: ChartData[] = ohlcvData
        .filter((candle) => candle && candle.length >= 6)
        .map((candle) => ({
          timestamp: candle[0] || 0,
          open: candle[1] || 0,
          high: candle[2] || 0,
          low: candle[3] || 0,
          close: candle[4] || 0,
          volume: candle[5] || 0,
        }))
        .filter((data) => data.timestamp > 0 && data.close > 0)
        .sort((a, b) => a.timestamp - b.timestamp);

      if (chartData.length < 2) {
        logger.warn(`Insufficient data points for ${symbol} chart`);
        return null;
      }

      // Calculate metrics
      const firstPrice = chartData[0]?.open || 0;
      const lastPrice = chartData[chartData.length - 1]?.close || 0;
      const priceChange = lastPrice - firstPrice;
      const priceChangePercent = (priceChange / firstPrice) * 100;
      const highestPrice = Math.max(...chartData.map((d) => d.high));
      const lowestPrice = Math.min(...chartData.map((d) => d.low));
      const totalVolume = chartData.reduce((sum, d) => sum + d.volume, 0);

      // Generate chart image
      const filename = `${symbol}_${network}_${Date.now()}.png`;
      const imagePath = join(this.outputDir, filename);

      await this.drawChart(
        chartData,
        imagePath,
        {
          ...config,
          title: config.title || `${symbol} Price Chart`,
          subtitle:
            config.subtitle ||
            `${this.formatTimeframe(
              config.timeframe
            )} • ${network.toUpperCase()}`,
        },
        symbol
      );

      return {
        imagePath,
        filename,
        chartData,
        priceChange,
        priceChangePercent,
        highestPrice,
        lowestPrice,
        totalVolume,
      };
    } catch (error) {
      logger.error(`Failed to generate chart for ${symbol}:`, error);
      return null;
    }
  }

  /**
   * Draw the actual chart on canvas
   */
  private async drawChart(
    data: ChartData[],
    outputPath: string,
    options: Required<ChartOptions>,
    tokenSymbol?: string
  ): Promise<void> {
    const canvas = createCanvas(options.width, options.height);
    const ctx = canvas.getContext("2d");

    // Set up colors and styles
    const colors = {
      background: "#0a0e1a",
      grid: "#1a1e2e",
      text: "#e0e0e0",
      textSecondary: "#a0a0a0",
      green: "#26a69a",
      red: "#ef5350",
      volume: "#424242",
      watermark: "#333333",
    };

    // Clear canvas with dark background
    ctx.fillStyle = colors.background;
    ctx.fillRect(0, 0, options.width, options.height);

    // Calculate chart area
    const padding = {
      top: 60,
      right: 60,
      bottom: options.showVolume ? 120 : 60,
      left: 100, // Increased from 80 to prevent price label overflow
    };

    const chartArea = {
      x: padding.left,
      y: padding.top,
      width: options.width - padding.left - padding.right,
      height: options.height - padding.top - padding.bottom,
    };

    const priceChartHeight = options.showVolume
      ? chartArea.height * 0.7
      : chartArea.height;
    const volumeChartHeight = options.showVolume ? chartArea.height * 0.25 : 0;
    const volumeChartY = chartArea.y + priceChartHeight + 10;

    // Get price and volume ranges
    const prices = data.flatMap((d) => [d.open, d.high, d.low, d.close]);
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);
    const priceRange = maxPrice - minPrice;
    const priceMargin = priceRange * 0.1;

    const volumes = data.map((d) => d.volume);
    const maxVolume = Math.max(...volumes);

    // Helper functions
    const getX = (index: number): number => {
      return chartArea.x + (index / (data.length - 1)) * chartArea.width;
    };

    const getY = (price: number): number => {
      return (
        chartArea.y +
        priceChartHeight -
        ((price - minPrice + priceMargin) / (priceRange + 2 * priceMargin)) *
          priceChartHeight
      );
    };

    const getVolumeY = (volume: number): number => {
      return (
        volumeChartY +
        volumeChartHeight -
        (volume / maxVolume) * volumeChartHeight
      );
    };

    // Draw grid lines
    this.drawGrid(ctx, chartArea, priceChartHeight, colors.grid);

    // Draw volume bars if enabled
    if (options.showVolume) {
      this.drawVolumeBars(
        ctx,
        data,
        getX,
        volumeChartY,
        volumeChartHeight,
        maxVolume,
        colors
      );
    }

    // Draw candlesticks
    this.drawCandlesticks(ctx, data, getX, getY, colors);

    // Draw price line
    this.drawPriceLine(ctx, data, getX, getY, colors.text);

    // Draw labels and text
    this.drawLabels(
      ctx,
      data,
      chartArea,
      priceChartHeight,
      options,
      minPrice,
      maxPrice,
      priceRange,
      colors
    );

    // Fetch and draw token image
    let tokenImage = null;
    let titleStartX = 20;

    if (tokenSymbol) {
      try {
        tokenImage = await this.fetchTokenImage(tokenSymbol);
        if (tokenImage) {
          // Draw token image (32x32 circular)
          this.drawTokenImage(ctx, tokenImage, 20, 5, 32);
          titleStartX = 60; // Move title to the right of the image
        }
      } catch (error) {
        logger.warn(`Failed to load token image for ${tokenSymbol}:`, error);
      }
    }

    // Draw title and subtitle
    ctx.fillStyle = colors.text;
    ctx.font = "bold 18px Arial";
    ctx.textAlign = "left";
    ctx.fillText(options.title, titleStartX, 30);

    ctx.fillStyle = colors.textSecondary;
    ctx.font = "12px Arial";
    ctx.fillText(options.subtitle, titleStartX, 50);

    // Draw price change indicator
    const firstPrice = data[0]?.open || 0;
    const lastPrice = data[data.length - 1]?.close || 0;
    const priceChange = lastPrice - firstPrice;
    const priceChangePercent = (priceChange / firstPrice) * 100;

    const changeColor = priceChange >= 0 ? colors.green : colors.red;
    const changeText = `${
      priceChange >= 0 ? "+" : ""
    }${priceChangePercent.toFixed(2)}%`;

    ctx.fillStyle = changeColor;
    ctx.font = "bold 16px Arial";
    ctx.textAlign = "right";
    ctx.fillText(changeText, options.width - 20, 30);

    ctx.fillStyle = colors.text;
    ctx.font = "12px Arial";
    ctx.fillText(this.formatPrice(lastPrice), options.width - 20, 50);

    // Draw watermark
    ctx.fillStyle = colors.watermark;
    ctx.font = "10px Arial";
    ctx.textAlign = "right";
    ctx.fillText(options.watermark, options.width - 10, options.height - 10);

    // Save the image
    const buffer = canvas.toBuffer("image/png");
    writeFileSync(outputPath, buffer);

    logger.info(`Chart saved to ${outputPath}`);
  }

  private drawGrid(
    ctx: CanvasRenderingContext2D,
    chartArea: any,
    priceChartHeight: number,
    gridColor: string
  ): void {
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;

    // Horizontal grid lines
    for (let i = 0; i <= 5; i++) {
      const y = chartArea.y + (i / 5) * priceChartHeight;
      ctx.beginPath();
      ctx.moveTo(chartArea.x, y);
      ctx.lineTo(chartArea.x + chartArea.width, y);
      ctx.stroke();
    }

    // Vertical grid lines
    for (let i = 0; i <= 6; i++) {
      const x = chartArea.x + (i / 6) * chartArea.width;
      ctx.beginPath();
      ctx.moveTo(x, chartArea.y);
      ctx.lineTo(x, chartArea.y + priceChartHeight);
      ctx.stroke();
    }
  }

  private drawVolumeBars(
    ctx: CanvasRenderingContext2D,
    data: ChartData[],
    getX: (index: number) => number,
    volumeChartY: number,
    volumeChartHeight: number,
    maxVolume: number,
    colors: any
  ): void {
    data.forEach((candle, index) => {
      const x = getX(index);
      const volumeHeight = (candle.volume / maxVolume) * volumeChartHeight;
      const isGreen = candle.close >= candle.open;

      ctx.fillStyle = isGreen ? colors.green + "40" : colors.red + "40";
      ctx.fillRect(
        x - 2,
        volumeChartY + volumeChartHeight - volumeHeight,
        4,
        volumeHeight
      );
    });
  }

  private drawCandlesticks(
    ctx: CanvasRenderingContext2D,
    data: ChartData[],
    getX: (index: number) => number,
    getY: (price: number) => number,
    colors: any
  ): void {
    data.forEach((candle, index) => {
      const x = getX(index);
      const openY = getY(candle.open);
      const closeY = getY(candle.close);
      const highY = getY(candle.high);
      const lowY = getY(candle.low);

      const isGreen = candle.close >= candle.open;
      const color = isGreen ? colors.green : colors.red;

      // Draw wick
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, highY);
      ctx.lineTo(x, lowY);
      ctx.stroke();

      // Draw body
      ctx.fillStyle = color;
      const bodyHeight = Math.abs(closeY - openY);
      const bodyY = Math.min(openY, closeY);
      ctx.fillRect(x - 3, bodyY, 6, Math.max(bodyHeight, 1));
    });
  }

  private drawPriceLine(
    ctx: CanvasRenderingContext2D,
    data: ChartData[],
    getX: (index: number) => number,
    getY: (price: number) => number,
    lineColor: string
  ): void {
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    data.forEach((candle, index) => {
      const x = getX(index);
      const y = getY(candle.close);

      if (index === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
  }

  private drawLabels(
    ctx: CanvasRenderingContext2D,
    data: ChartData[],
    chartArea: any,
    priceChartHeight: number,
    options: Required<ChartOptions>,
    minPrice: number,
    maxPrice: number,
    priceRange: number,
    colors: any
  ): void {
    // Draw price labels
    ctx.fillStyle = colors.text;
    ctx.font = "12px Arial";
    ctx.textAlign = "right";

    for (let i = 0; i <= 5; i++) {
      const price = maxPrice - (i / 5) * priceRange;
      const y = chartArea.y + (i / 5) * priceChartHeight;
      ctx.fillText(this.formatPrice(price), chartArea.x - 10, y + 4);
    }

    // Draw time labels
    ctx.textAlign = "center";
    ctx.fillStyle = colors.textSecondary;
    ctx.font = "10px Arial";

    for (let i = 0; i <= 5; i++) {
      const dataIndex = Math.floor((i / 5) * (data.length - 1));
      const x = chartArea.x + (i / 5) * chartArea.width;
      const timestamp = data[dataIndex]?.timestamp || 0;
      const time = new Date(timestamp * 1000);
      const label = this.formatTime(time, options.timeframe);

      ctx.fillText(label, x, options.height - 40);
    }
  }

  /**
   * Format price for display without scientific notation
   */
  private formatPrice(price: number): string {
    if (price >= 1000) {
      return `$${price.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
    } else if (price >= 1) {
      return `$${price.toFixed(4)}`;
    } else if (price >= 0.01) {
      return `$${price.toFixed(6)}`;
    } else if (price >= 0.001) {
      return `$${price.toFixed(8)}`;
    } else if (price >= 0.0001) {
      return `$${price.toFixed(10)}`;
    } else if (price >= 0.00001) {
      return `$${price.toFixed(12)}`;
    } else {
      // For extremely small prices, show more decimal places
      const str = price.toFixed(15);
      // Remove trailing zeros
      return `$${parseFloat(str).toString()}`;
    }
  }

  /**
   * Format time for display
   */
  private formatTime(date: Date, timeframe: string): string {
    switch (timeframe) {
      case "minute":
        return date.toLocaleTimeString("en-US", {
          hour: "2-digit",
          minute: "2-digit",
        });
      case "hour":
        return date.toLocaleTimeString("en-US", {
          month: "short",
          day: "numeric",
          hour: "2-digit",
        });
      case "day":
        return date.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
        });
      default:
        return date.toLocaleDateString("en-US");
    }
  }

  /**
   * Fetch token image from CoinGecko API
   */
  private async fetchTokenImage(tokenSymbol: string): Promise<any | null> {
    try {
      // First try to find the token by symbol in CoinGecko
      const searchUrl = `https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(
        tokenSymbol
      )}`;
      const searchResponse = await fetch(searchUrl);

      if (!searchResponse.ok) {
        logger.warn(
          `Failed to search for token ${tokenSymbol}: ${searchResponse.status}`
        );
        return null;
      }

      const searchData = (await searchResponse.json()) as any;

      // Find the token in the search results
      const token = searchData.coins?.find(
        (coin: any) => coin.symbol?.toLowerCase() === tokenSymbol.toLowerCase()
      );

      if (!token || !token.large) {
        logger.warn(`No image found for token ${tokenSymbol}`);
        return null;
      }

      // Load the image
      const image = await loadImage(token.large);
      return image;
    } catch (error) {
      logger.warn(`Error fetching image for ${tokenSymbol}:`, error);
      return null;
    }
  }

  /**
   * Draw token image on canvas
   */
  private drawTokenImage(
    ctx: CanvasRenderingContext2D,
    image: any,
    x: number,
    y: number,
    size: number = 32
  ): void {
    try {
      // Draw circular clipping path
      ctx.save();
      ctx.beginPath();
      ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
      ctx.clip();

      // Draw the image
      ctx.drawImage(image, x, y, size, size);

      // Restore context
      ctx.restore();

      // Draw circular border
      ctx.beginPath();
      ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
      ctx.strokeStyle = "#444444";
      ctx.lineWidth = 2;
      ctx.stroke();
    } catch (error) {
      logger.warn("Error drawing token image:", error);
    }
  }

  /**
   * Format timeframe for display
   */
  private formatTimeframe(timeframe: string): string {
    switch (timeframe) {
      case "minute":
        return "1m";
      case "hour":
        return "1h";
      case "day":
        return "1d";
      default:
        return timeframe;
    }
  }

  /**
   * Clean up old chart files
   */
  public cleanupOldCharts(maxAgeHours = 24): void {
    try {
      const now = Date.now();
      const maxAge = maxAgeHours * 60 * 60 * 1000;

      if (existsSync(this.outputDir)) {
        const fs = require("fs");
        const files = fs.readdirSync(this.outputDir);

        files.forEach((file: string) => {
          const filePath = join(this.outputDir, file);
          const stats = fs.statSync(filePath);

          if (now - stats.mtime.getTime() > maxAge) {
            fs.unlinkSync(filePath);
            logger.info(`Cleaned up old chart: ${file}`);
          }
        });
      }
    } catch (error) {
      logger.warn("Failed to cleanup old charts:", error);
    }
  }

  /**
   * Generate a surge visualization chart
   */
  public async generateSurgeChart(
    network: string,
    poolAddress: string,
    symbol: string,
    surgeData: {
      startTime: Date;
      endTime: Date;
      startPrice: number;
      currentPrice: number;
      percentChange: number;
    }
  ): Promise<ChartResult | null> {
    try {
      // Calculate timeframe based on surge duration
      const durationHours =
        (surgeData.endTime.getTime() - surgeData.startTime.getTime()) /
        (1000 * 60 * 60);
      const timeframe =
        durationHours <= 2 ? "minute" : durationHours <= 48 ? "hour" : "day";
      const periods =
        timeframe === "minute" ? 120 : timeframe === "hour" ? 48 : 30;

      const chartOptions: ChartOptions = {
        width: 900,
        height: 600,
        timeframe,
        periods,
        showVolume: true,
        title: `🚀 ${symbol}`,
        subtitle: `${
          surgeData.percentChange >= 0 ? "+" : ""
        }${surgeData.percentChange.toFixed(
          2
        )}% surge detected on ${network.toUpperCase()}`,
        watermark: "ChainAlphaAI • Real-time onchain Alpha detection",
      };

      return await this.generateTokenChart(
        network,
        poolAddress,
        symbol,
        chartOptions
      );
    } catch (error) {
      logger.error(`Failed to generate surge chart for ${symbol}:`, error);
      return null;
    }
  }
}

// Singleton instance
export const chartGenerator = new ChartGenerator();
