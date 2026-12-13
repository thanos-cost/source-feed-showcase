# source-feed

<!-- Source Feed profile, written by an AI model from this project's README, context documents,
     dependency names, commit titles and issue titles. Edit it in plain language.
     Source Feed rewrites it only when the project has changed a lot, and keeps the text it replaces.
     Lines inside these comment marks are guidance and are ignored. -->

## Approved summary

<!-- A few sentences on what this project is and needs. Explanations receive this text. -->

Source Feed is a personal daily reading engine that gathers a few relevant outside items per project each day, ranks them against a hand-written profile for each project, and refines the ranking from thumbs up and thumbs down reactions. It is a TypeScript app on Node with a local web page, built from a restarted design. It needs outside material on feed ranking and relevance scoring, LLM-based scoring and briefing cost control, focused web search, and learning from user feedback.

## Approved search terms

<!-- One term per line, starting with "- ". Only these words are sent to public search services. -->

- personalized content ranking
- learning to rank feedback
- LLM relevance scoring
- two-stage reranking pipeline
- focused web search
- RSS feed aggregation
- recommender system cold start
- LLM cost optimization caching
- daily digest generation
- thumbs feedback recommendation

## Questions and interests

<!-- One per line, starting with "- ". Items that answer these are lifted. -->

- How do two-stage ranking pipelines combine cheap filtering with a costlier LLM relevance judgment?
- What methods let a ranker learn from sparse thumbs up and thumbs down reactions without overfitting?
- How can a replay measure evaluate a feed ranker against logged reactions?
- How do other personal feed tools select a varied edition instead of repeating similar items?
- What are practical ways to cap LLM spend per day while keeping briefing quality?
- How do focused web search services return fresh, relevant results for a stored query profile?
- How should a feed detect and report unhealthy sources such as broken feeds or stale sites?

## Things to avoid

<!-- One per line, starting with "- ". Items about these are pushed down. -->

- Enterprise news aggregation platforms and their marketing material
- Generic social media trend analysis
- Cryptocurrency or NFT news
- Full-stack framework comparisons unrelated to local single-user apps
- Generic AI chatbot product announcements
- Sentiment analysis of public opinion
- Mobile app store ranking
