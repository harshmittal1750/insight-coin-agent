import axios, { AxiosResponse } from "axios";
import { PriceData, CoinGeckoResponse, CryptoAPIError } from "../../types";
import { config } from "../../config";
import { logger, logAPIError } from "../../utils/logger";

export class PriceFetcher {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly requestDelay: number = 1000; // 1 second between requests

  constructor() {
    this.baseUrl = config.crypto.apiUrl;
    this.apiKey = config.crypto.apiKey;
  }

  /**
   * Fetch price data for top cryptocurrencies
   * @param limit Number of top coins to fetch (default: 100)
   * @returns Array of price data
   */
  public async fetchTopCoins(limit: number = 100): Promise<PriceData[]> {
    try {
      logger.info(`Fetching price data for top ${limit} cryptocurrencies`);

      const url = `${this.baseUrl}/coins/markets`;
      const params = {
        vs_currency: "usd",
        order: "market_cap_desc",
        per_page: limit,
        page: 1,
        sparkline: false,
        price_change_percentage: "1h,24h,7d",
        ...(this.apiKey && { x_cg_demo_api_key: this.apiKey }),
      };

      const response: AxiosResponse<CoinGeckoResponse[]> = await axios.get(
        url,
        {
          params,
          headers: {
            Accept: "application/json",
            "User-Agent": "alphachainai/1.0",
            ...(this.apiKey && { "X-CG-Demo-API-Key": this.apiKey }),
          },
          timeout: 10000,
        }
      );

      if (response.status !== 200) {
        throw new CryptoAPIError(
          `API returned status ${response.status}`,
          response.status
        );
      }

      const priceData = this.transformApiResponse(response.data);
      logger.info(
        `Successfully fetched data for ${priceData.length} cryptocurrencies`
      );

      return priceData;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        const statusCode = error.response?.status;
        const message = error.response?.data?.error?.message || error.message;
        logAPIError("CoinGecko", new Error(message), statusCode);
        throw new CryptoAPIError(
          `Failed to fetch crypto prices: ${message}`,
          statusCode
        );
      }

      logAPIError("CoinGecko", error as Error);
      throw new CryptoAPIError(
        `Unexpected error fetching crypto prices: ${error}`
      );
    }
  }

  /**
   * Fetch price data for specific coins by their IDs
   * @param coinIds Array of CoinGecko coin IDs
   * @returns Array of price data
   */
  public async fetchSpecificCoins(coinIds: string[]): Promise<PriceData[]> {
    try {
      logger.info(
        `Fetching price data for specific coins: ${coinIds.join(", ")}`
      );

      const url = `${this.baseUrl}/coins/markets`;
      const params = {
        vs_currency: "usd",
        ids: coinIds.join(","),
        order: "market_cap_desc",
        per_page: coinIds.length,
        page: 1,
        sparkline: false,
        price_change_percentage: "1h,24h,7d",
        ...(this.apiKey && { x_cg_demo_api_key: this.apiKey }),
      };

      const response: AxiosResponse<CoinGeckoResponse[]> = await axios.get(
        url,
        {
          params,
          headers: {
            Accept: "application/json",
            "User-Agent": "alphachainai/1.0",
            ...(this.apiKey && { "X-CG-Demo-API-Key": this.apiKey }),
          },
          timeout: 10000,
        }
      );

      const priceData = this.transformApiResponse(response.data);
      logger.info(
        `Successfully fetched data for ${priceData.length} specific cryptocurrencies`
      );

      return priceData;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        const statusCode = error.response?.status;
        const message = error.response?.data?.error?.message || error.message;
        logAPIError("CoinGecko", new Error(message), statusCode);
        throw new CryptoAPIError(
          `Failed to fetch specific coins: ${message}`,
          statusCode
        );
      }

      logAPIError("CoinGecko", error as Error);
      throw new CryptoAPIError(
        `Unexpected error fetching specific coins: ${error}`
      );
    }
  }

  /**
   * Get trending coins from CoinGecko
   * @returns Array of trending coin price data
   */
  public async fetchTrendingCoins(): Promise<PriceData[]> {
    try {
      logger.info("Fetching trending cryptocurrencies");

      // First get trending coin IDs
      const trendingUrl = `${this.baseUrl}/search/trending`;
      const trendingResponse = await axios.get(trendingUrl, {
        headers: {
          Accept: "application/json",
          "User-Agent": "alphachainai/1.0",
          ...(this.apiKey && { "X-CG-Demo-API-Key": this.apiKey }),
        },
        timeout: 10000,
      });

      const trendingCoinIds = trendingResponse.data.coins
        .slice(0, 20) // Get top 20 trending
        .map((coin: any) => coin.item.id);

      // Then fetch their price data
      return await this.fetchSpecificCoins(trendingCoinIds);
    } catch (error) {
      if (axios.isAxiosError(error)) {
        const statusCode = error.response?.status;
        const message = error.response?.data?.error?.message || error.message;
        logAPIError("CoinGecko Trending", new Error(message), statusCode);
        throw new CryptoAPIError(
          `Failed to fetch trending coins: ${message}`,
          statusCode
        );
      }

      logAPIError("CoinGecko Trending", error as Error);
      throw new CryptoAPIError(
        `Unexpected error fetching trending coins: ${error}`
      );
    }
  }

  /**
   * Transform CoinGecko API response to our internal format
   * @param apiData Raw API response data
   * @returns Transformed price data array
   */
  private transformApiResponse(apiData: CoinGeckoResponse[]): PriceData[] {
    return apiData.map((coin) => ({
      id: coin.id,
      symbol: coin.symbol.toUpperCase(),
      name: coin.name,
      current_price: coin.current_price,
      price_change_1h: coin.price_change_percentage_1h_in_currency || 0,
      price_change_24h: coin.price_change_percentage_24h_in_currency || 0,
      price_change_7d: coin.price_change_percentage_7d_in_currency || 0,
      volume_24h: coin.total_volume,
      market_cap: coin.market_cap,
      last_updated: new Date(coin.last_updated),
    }));
  }

  /**
   * Add delay between API requests to respect rate limits
   */
  private async delay(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, this.requestDelay));
  }
}

// Singleton instance
export const priceFetcher = new PriceFetcher();
