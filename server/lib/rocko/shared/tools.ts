import type { MarcoToolDefinition } from "./events";

export const MARCO_TOOLS: MarcoToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "image_search",
      description:
        "Search the public web for images. Use this whenever the user asks for images, pictures, photos, illustrations, a visual, a fact file, or a profile with a photo. Do not use web_search for an image request. Put the returned images at the top of the answer.",
      parameters: {
        type: "object",
        properties: {
          objective: {
            type: "string",
            description:
              "A self-contained description of the images wanted, including the subject and any important visual details.",
          },
          queries: {
            type: "array",
            items: { type: "string" },
            description:
              "1-3 short keyword image queries, about 3-6 words each.",
          },
        },
        required: ["objective", "queries"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "web_search",
      description:
        "Search the public web for current facts, news, market context, pricing, competitors, or anything the user asks about that may have changed recently. Do not use it for pure writing, planning, or reasoning that needs no external facts.",
      parameters: {
        type: "object",
        properties: {
          objective: {
            type: "string",
            description:
              "A self-contained description of what to find and why, including any context from the conversation.",
          },
          queries: {
            type: "array",
            items: { type: "string" },
            description:
              "1-3 short keyword queries, about 3-6 words each. Do not repeat the full question.",
          },
        },
        required: ["objective", "queries"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_url",
      description:
        "Open one public web page and return its readable text. Use this after web_search when the excerpts are not enough, or when the user gives a specific URL to read. Do not fetch a page you already read.",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "The full http or https URL to read.",
          },
        },
        required: ["url"],
        additionalProperties: false,
      },
    },
  },
];

export const SKILL_SEARCH_TOOL: MarcoToolDefinition = {
  type: "function",
  function: {
    name: "search_skills",
    description:
      "Search Rocko's skill library for a more specific playbook. Use this when the request is unusual, or when you need the exact structure for a deliverable such as a pitch deck, research brief, or launch plan.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "What kind of help or deliverable the user needs.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
};
