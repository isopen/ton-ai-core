import type { SearchEndpoints } from '@ton-ai/durevengine';

export const DUREV_SEARCH_ENDPOINTS: SearchEndpoints = {
    brave: process.env.DUREV_SEARCH_BRAVE_URL || 'https://api.search.brave.com/res/v1/web/search',
    tavily: process.env.DUREV_SEARCH_TAVILY_URL || 'https://api.tavily.com/search',
    serper: process.env.DUREV_SEARCH_SERPER_URL || 'https://google.serper.dev/search',
};
