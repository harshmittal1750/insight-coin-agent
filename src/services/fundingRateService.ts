import { logger } from "../utils/logger";
import axios from "axios";

export interface FundingRateSource {
  source: string;
  funding_rate: string;
  funding_interval_s: number;
  mark_price: string;
  volume_24h: string;
}

export interface FundingRateData {
  ticker: string;
  name: string;
  sources: FundingRateSource[];
}

export interface AnnualFundingRate {
  annualRate: number;
  fundingRate: number;
  fundingInterval: number;
  source: string;
  markPrice: string;
}

export class FundingRateService {
  private readonly baseUrl =
    "https://chainalphaai-backend-production.up.railway.app/funding-rates";
  private readonly requestTimeout = 5000; // 5 seconds timeout

  /**
   * Fetch funding rates for a specific token ticker
   * @param ticker Token ticker symbol (e.g., "SOMI", "BTC")
   * @returns Funding rate data or null if not available
   */
  public async getFundingRates(
    ticker: string
  ): Promise<FundingRateData | null> {
    try {
      const url = `${this.baseUrl}/${ticker.toUpperCase()}`;
      logger.info(`📊 Fetching funding rates for ${ticker} from ${url}`);

      const response = await axios.get<FundingRateData>(url, {
        timeout: this.requestTimeout,
        validateStatus: (status) => status === 200, // Only accept 200 as success
      });

      if (
        !response.data ||
        !response.data.sources ||
        response.data.sources.length === 0
      ) {
        logger.info(`No funding rate sources available for ${ticker}`);
        return null;
      }

      logger.info(
        `✅ Retrieved ${response.data.sources.length} funding rate source(s) for ${ticker}`
      );
      return response.data;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 404) {
          logger.info(`ℹ️ No funding rate data available for ${ticker}`);
        } else if (error.code === "ECONNABORTED") {
          logger.warn(
            `⏱️ Funding rate request timeout for ${ticker} (${this.requestTimeout}ms)`
          );
        } else {
          logger.warn(
            `⚠️ Failed to fetch funding rates for ${ticker}: ${error.message}`
          );
        }
      } else {
        logger.warn(
          `⚠️ Unexpected error fetching funding rates for ${ticker}:`,
          error
        );
      }
      return null;
    }
  }

  /**
   * Calculate annual funding rate from funding rate and interval
   * @param fundingRate Funding rate as a percentage (e.g., "-7.846567" for -7.846567%)
   * @param fundingIntervalSeconds Funding interval in seconds
   * @returns Annual funding rate as a percentage
   */
  public calculateAnnualFundingRate(
    fundingRate: string,
    fundingIntervalSeconds: number
  ): number {
    const rate = parseFloat(fundingRate);
    if (isNaN(rate) || fundingIntervalSeconds <= 0) {
      throw new Error("Invalid funding rate or interval");
    }

    // Calculate how many funding periods occur in a year
    const secondsPerYear = 365.25 * 24 * 60 * 60; // Account for leap years
    const periodsPerYear = secondsPerYear / fundingIntervalSeconds;

    // Calculate annual rate (simple compounding)
    const annualRate = rate * periodsPerYear;

    return annualRate;
  }

  /**
   * Get the best (most reliable) funding rate source from the data
   * Prioritizes sources with higher volume and more frequent intervals
   * @param fundingData Funding rate data
   * @returns Best funding rate source or null
   */
  public getBestFundingSource(
    fundingData: FundingRateData
  ): FundingRateSource | null {
    if (!fundingData.sources || fundingData.sources.length === 0) {
      return null;
    }

    // Sort by volume (descending) to get the most liquid source
    const sortedSources = [...fundingData.sources].sort((a, b) => {
      const volumeA = parseFloat(a.volume_24h) || 0;
      const volumeB = parseFloat(b.volume_24h) || 0;
      return volumeB - volumeA;
    });

    return sortedSources[0] || null;
  }

  /**
   * Get annual funding rate for a token
   * @param ticker Token ticker symbol
   * @returns Annual funding rate data or null if not available
   */
  public async getAnnualFundingRate(
    ticker: string
  ): Promise<AnnualFundingRate | null> {
    try {
      const fundingData = await this.getFundingRates(ticker);
      if (!fundingData) {
        return null;
      }

      const bestSource = this.getBestFundingSource(fundingData);
      if (!bestSource) {
        return null;
      }

      const annualRate = this.calculateAnnualFundingRate(
        bestSource.funding_rate,
        bestSource.funding_interval_s
      );

      return {
        annualRate,
        fundingRate: parseFloat(bestSource.funding_rate),
        fundingInterval: bestSource.funding_interval_s,
        source: bestSource.source,
        markPrice: bestSource.mark_price,
      };
    } catch (error) {
      logger.warn(
        `⚠️ Failed to calculate annual funding rate for ${ticker}:`,
        error
      );
      return null;
    }
  }

  /**
   * Format annual funding rate for display in tweets
   * @param annualFunding Annual funding rate data
   * @returns Formatted string for tweet
   */
  public formatForTweet(annualFunding: AnnualFundingRate): string {
    const sign = annualFunding.annualRate >= 0 ? "+" : "";
    const rateFormatted = Math.abs(annualFunding.annualRate).toFixed(1);
    const emoji = annualFunding.annualRate >= 0 ? "📈" : "📉";

    // If the rate is positive (longs paying shorts), indicate it's expensive to long
    // If negative (shorts paying longs), indicate it's expensive to short
    const interpretation =
      annualFunding.annualRate >= 0
        ? "Longs paying"
        : "Shorts paying";

    return `${emoji} Annual Funding: ${sign}${rateFormatted}% (${interpretation})`;
  }
}

// Singleton instance
export const fundingRateService = new FundingRateService();
