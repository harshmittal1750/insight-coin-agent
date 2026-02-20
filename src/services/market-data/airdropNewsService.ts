import axios from "axios";
import { AirdropNewsItem } from "../../types";
import { logger } from "../../utils/logger";

const API_URL = "https://news.treeofalpha.com/api/news?limit=10";

/**
 * Strong indicators — if any of these appear, the news is very likely about an actual token airdrop.
 * These are multi-word phrases that are specific to token distribution events.
 */
const STRONG_AIRDROP_PHRASES = [
  "airdrop",
  "airdrops",
  "airdrop claim",
  "airdrop distribution",
  "airdrop allocation",
  "airdrop eligibility",
  "airdrop checker",
  "token airdrop",
  "token distribution",
  "token claim",
  "claim your tokens",
  "claim tokens",
  "claim airdrop",
  "airdrop snapshot",
  "snapshot for airdrop",
  "token generation event",
  "tge date",
  "tge launch",
  "retroactive airdrop",
  "airdrop farming",
  "airdrop season",
  "free token distribution",
  "eligibility for airdrop",
  "airdrop criteria",
  "confirm airdrop",
  "announces airdrop",
  "announced airdrop",
  "announcing airdrop",
  "launch airdrop",
  "launches airdrop",
  "distribute tokens",
  "distributing tokens",
  "drop tokens",
  "dropping tokens",
];

/**
 * Words that, when found near "airdrop" keywords, confirm it's about token distribution.
 * Used for secondary validation.
 */
const AIRDROP_CONTEXT_WORDS = [
  "eligible",
  "eligibility",
  "wallet",
  "wallets",
  "snapshot",
  "claim",
  "claiming",
  "distribute",
  "distribution",
  "recipients",
  "receive",
  "reward",
  "stakers",
  "holders",
  "users",
  "community",
  "supply",
  "tokenomics",
  "vesting",
];

/**
 * Exclusion phrases — if these appear alongside weak matches, reject the item.
 * These indicate the news is NOT about an actual token airdrop.
 */
const EXCLUSION_PHRASES = [
  "nft claim",
  "skin claim",
  "game claim",
  "playtest",
  "merch claim",
  "rewards claim",
  "fund allocation",
  "budget allocation",
  "capital allocation",
  "resource allocation",
  "strategic allocation",
  "portfolio allocation",
  "treasury allocation",
];

export class AirdropNewsService {
  async fetchNews(): Promise<AirdropNewsItem[]> {
    try {
      const response = await axios.get<AirdropNewsItem[]>(API_URL, {
        timeout: 10000,
        headers: {
          Accept: "application/json",
          "User-Agent": "InsightCoin-AI/1.0",
        },
      });

      logger.info(
        `Fetched ${response.data.length} news items from Tree of Alpha`
      );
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

  filterAirdropNews(newsItems: AirdropNewsItem[]): AirdropNewsItem[] {
    return newsItems.filter((item) => {
      const text = `${item.title} ${item.en || ""}`.toLowerCase();

      // Reject non-English content — check for CJK, Korean, Arabic, Cyrillic, Thai, etc.
      if (/[\u3000-\u9fff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u3040-\u309f\u30a0-\u30ff\u0e00-\u0e7f]/.test(item.title)) {
        return false;
      }

      // Check exclusion phrases first — reject immediately
      if (EXCLUSION_PHRASES.some((phrase) => text.includes(phrase))) {
        return false;
      }

      // Check for strong airdrop phrases — high confidence match
      const hasStrongPhrase = STRONG_AIRDROP_PHRASES.some((phrase) =>
        text.includes(phrase)
      );

      if (!hasStrongPhrase) {
        return false;
      }

      // If the match is just the word "airdrop" mentioned once in a long text,
      // require additional context words to confirm it's actually about a token airdrop
      const airdropMentions = (text.match(/airdrop/g) || []).length;
      const hasTGE = text.includes("tge");
      const hasTokenDistribution = text.includes("token distribution");

      // Strong signals pass directly
      if (airdropMentions >= 2 || hasTGE || hasTokenDistribution) {
        logger.info(
          `Airdrop match (strong): ${item.title.substring(0, 80)}...`
        );
        return true;
      }

      // Single "airdrop" mention — require at least one context word
      const hasContext = AIRDROP_CONTEXT_WORDS.some((word) =>
        text.includes(word)
      );

      if (hasContext) {
        logger.info(
          `Airdrop match (confirmed): ${item.title.substring(0, 80)}...`
        );
        return true;
      }

      logger.debug(
        `Airdrop rejected (weak match, no context): ${item.title.substring(0, 80)}...`
      );
      return false;
    });
  }
}

export const airdropNewsService = new AirdropNewsService();
