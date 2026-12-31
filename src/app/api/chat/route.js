import { executeAiProviderOrchestration } from "@convex/crm/lib/majorCapabilityPreparation";
import { convertToModelMessages } from "ai";
import { conciergeInstructions, withContinuation } from "@/lib/ai/citiusTravelAssistant";
import { askFreeModel } from "@/lib/ai/freeModel";
import { createAiProviderResponse, createSiteAnswerResponse } from "@/lib/ai/providerStream";
import { modelRequestsAllowed } from "@/lib/ai/requestAllowance";
import { AI_RUNTIME_POLICIES } from "@/lib/ai/runtimePolicy";
import { consumeSharedAiRateLimit, recordAiTelemetry } from "@/lib/ai/runtimeService";
import { allowanceUsedUpAnswer, answerFromSite } from "@/lib/ai/siteAnswers";
import { getClientIp, isAllowedSiteOrigin } from "@/lib/contact/spam-guard";
import {
  isTurnstileConfigured,
  isTurnstilePartiallyConfigured,
  verifyTurnstileToken,
} from "@/lib/contact/turnstile";
import { isJsonObject, readJsonBodyWithinLimit } from "@/lib/http/readJsonBody";
import { withApiRequestLogging } from "@/lib/observability/api-log";
import { resolveOperationalControl } from "@/lib/operationalControls/runtimeService";

export const maxDuration = 60;

const MAX_CHAT_BODY_BYTES = 64 * 1024;
const MAX_CHAT_MESSAGES = 20;
const MAX_CHAT_MESSAGE_CHARS = 4000;
const CHAT_POLICY = AI_RUNTIME_POLICIES.concierge;

function normalizeChatMessage(msg) {
  const role = msg?.role === "assistant" || msg?.role === "user" ? msg.role : "user";
  const rawParts = Array.isArray(msg?.parts)
    ? msg.parts
    : [{ text: msg?.content || "", type: "text" }];
  const parts = rawParts.flatMap((part) => {
    if (part?.type !== "text") {
      return [];
    }
    const text = String(part.text || "").slice(0, MAX_CHAT_MESSAGE_CHARS);
    return text.trim().length > 0 ? [{ text, type: "text" }] : [];
  });

  return {
    id: String(msg?.id || crypto.randomUUID()),
    parts,
    role,
  };
}

/** The conversation as sent, cut to size, or null when it is not one. */
function readConversation(messages) {
  if (!Array.isArray(messages) || messages.length > MAX_CHAT_MESSAGES) {
    return null;
  }
  const uiMessages = messages.flatMap((msg) => {
    const normalized = normalizeChatMessage(msg);
    return normalized.parts.length > 0 ? [normalized] : [];
  });
  const latest = uiMessages.at(-1);
  const siteAnswer =
    latest?.role === "user" ? answerFromSite(latest.parts.map(({ text }) => text).join(" ")) : null;
  return { siteAnswer, uiMessages };
}

const STREAM_ERROR = "Citius Concierge could not complete that response. Please try again.";

async function chatAvailabilityResponse(resolveControl) {
  try {
    const control = await resolveControl("ai.concierge");
    if (!control.enabled) {
      return new Response(JSON.stringify({ error: "Citius Concierge is currently paused." }), {
        headers: { "Content-Type": "application/json" },
        status: 503,
      });
    }
    return null;
  } catch (error) {
    console.error("Chat operational-control error:", error);
    return new Response(JSON.stringify({ error: "Chat service is temporarily unavailable." }), {
      headers: { "Content-Type": "application/json" },
      status: 503,
    });
  }
}

export async function handleChatRequest(
  req,
  {
    consumeRateLimit = consumeSharedAiRateLimit,
    resolveControl = resolveOperationalControl,
    turnstileVerifier = verifyTurnstileToken,
  } = {}
) {
  try {
    if (!isAllowedSiteOrigin(req)) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        headers: { "Content-Type": "application/json" },
        status: 403,
      });
    }

    const body = await readJsonBodyWithinLimit(req, MAX_CHAT_BODY_BYTES);
    if (!body.ok) {
      return new Response(
        JSON.stringify({
          error:
            body.reason === "too_large" ? "Chat request is too large." : "Invalid chat request.",
        }),
        {
          headers: { "Content-Type": "application/json" },
          status: body.reason === "too_large" ? 413 : 400,
        }
      );
    }

    if (!isJsonObject(body.value)) {
      return new Response(JSON.stringify({ error: "Invalid chat request." }), {
        headers: { "Content-Type": "application/json" },
        status: 400,
      });
    }

    if (
      process.env.NODE_ENV === "production" &&
      (isTurnstilePartiallyConfigured() || !isTurnstileConfigured())
    ) {
      return new Response(JSON.stringify({ error: "Chat service is temporarily unavailable." }), {
        headers: { "Content-Type": "application/json" },
        status: 503,
      });
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return new Response(JSON.stringify({ error: "Chat service is not configured." }), {
        headers: { "Content-Type": "application/json" },
        status: 500,
      });
    }

    // Side by side, and both must agree before this question counts against the visitor's limit.
    const [unavailableResponse, challenge] = await Promise.all([
      chatAvailabilityResponse(resolveControl),
      isTurnstileConfigured()
        ? turnstileVerifier(body.value.turnstileToken, getClientIp(req))
        : { ok: true },
    ]);
    if (unavailableResponse) {
      return unavailableResponse;
    }
    if (!challenge.ok) {
      return new Response(
        JSON.stringify({ error: "Security verification failed. Please refresh and try again." }),
        {
          headers: { "Content-Type": "application/json" },
          status: 403,
        }
      );
    }

    let rateLimit;
    try {
      rateLimit = await consumeRateLimit({
        feature: "concierge",
        rawKey: getClientIp(req),
      });
    } catch (error) {
      console.error("Chat rate-limit storage error:", error);
      return new Response(JSON.stringify({ error: "Chat service is temporarily unavailable." }), {
        headers: { "Content-Type": "application/json" },
        status: 503,
      });
    }
    if (!rateLimit.allowed) {
      return new Response(
        JSON.stringify({ error: "Too many chat requests. Please try again shortly." }),
        {
          headers: {
            "Content-Type": "application/json",
            "Retry-After": String(rateLimit.retryAfterSec),
          },
          status: 429,
        }
      );
    }

    const conversation = readConversation(body.value.messages);
    if (!conversation) {
      return new Response(JSON.stringify({ error: "Invalid chat request." }), {
        headers: { "Content-Type": "application/json" },
        status: 400,
      });
    }
    const { siteAnswer, uiMessages } = conversation;
    return await executeAiProviderOrchestration(
      {
        capability: "concierge",
        maxOutputTokens: CHAT_POLICY.maxOutputTokens,
        messages: await convertToModelMessages(withContinuation(uiMessages)),
        models: CHAT_POLICY.models,
        system: conciergeInstructions(uiMessages),
        totalTimeoutMs: CHAT_POLICY.totalTimeoutMs,
      },
      async ({ maxOutputTokens, messages: modelMessages, system }) => {
        const finalUnavailableResponse = await chatAvailabilityResponse(resolveControl);
        if (finalUnavailableResponse) {
          return finalUnavailableResponse;
        }
        if (siteAnswer) {
          return createSiteAnswerResponse(siteAnswer);
        }
        return createAiProviderResponse({
          allowanceUsedUpAnswer: allowanceUsedUpAnswer("Ask Citius to contact me"),
          feature: "concierge",
          maxRequests: modelRequestsAllowed(body.value.requestsLeft),
          onError: () => STREAM_ERROR,
          onTelemetry: recordAiTelemetry,
          policy: CHAT_POLICY,
          signal: req.signal,
          startModel: ({ model, signal }) =>
            askFreeModel({
              instructions: system,
              maxOutputTokens,
              messages: modelMessages,
              model,
              signal,
              temperature: 0.35,
            }),
        });
      }
    );
  } catch (error) {
    console.error("Chat API error:", error);
    return new Response(JSON.stringify({ error: STREAM_ERROR }), {
      headers: { "Content-Type": "application/json" },
      status: 500,
    });
  }
}

export async function POST(request) {
  return await withApiRequestLogging(request, "/api/chat", () => handleChatRequest(request));
}
