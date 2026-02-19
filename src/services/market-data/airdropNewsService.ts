import axios from "axios";
import { AirdropNewsItem } from "../../types";
import { logger } from "../../utils/logger";

const API_URL = "https://news.treeofalpha.com/api/news?limit=10";

const AIRDROP_KEYWORDS = [
  "airdrop",
  "airdrops",
  "token distribution",
  "token claim",
  "free tokens",
  "snapshot",
  "claim",
  "allocation",
  "token generation",
  "TGE",
];

export class AirdropNewsService {
  /**
   * Fetch latest news from Tree of Alpha API
   */
  async fetchNews(): Promise<AirdropNewsItem[]> {
    try {
      const response = await axios.get<AirdropNewsItem[]>(API_URL, {
        timeout: 10000,
        headers: {
          Accept: "application/json",
          "User-Agent": "InsightCoin-AI/1.0",
        },
      });

      logger.info(`📡 Fetched ${response.data.length} news items from Tree of Alpha`);
      return response.data;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        logger.error("Failed to fetch airdrop news:", error.message);
        if (error.response) {
          logger.error(`Response status: ${error.response.status}`);
        }
      } else {
        logger.error("Unexpected error fetching airdrop news:", error);
      }
      return [];
    }
  }

  /**
   * Filter news items for airdrop-related content
   */
  filterAirdropNews(newsItems: AirdropNewsItem[]): AirdropNewsItem[] {
    return newsItems.filter((item) => {
      const searchText = `${item.title} ${item.en || ""}`.toLowerCase();
      return AIRDROP_KEYWORDS.some((keyword) =>
        searchText.includes(keyword.toLowerCase())
      );
    });
  }
}

export const airdropNewsService = new AirdropNewsService();
