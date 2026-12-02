"use client";
import { scanCacheKey } from "@/lib/localScanCache";

import { readEvidence } from "@/core/customer/evidence";
import { answerLabelQuestion } from "@/core/customer/labelTools";
import { useState, useEffect } from "react";
import { Send, X, ShieldAlert, Bot, Bookmark } from "lucide-react";

interface Citation {
  fieldKey: string;
  panel: string;
  snippet: string;
}

interface Message {
  sender: "user" | "bot";
  text: string;
  citations?: Citation[];
  timestamp: string;
}

interface FieldInput {
  key: string;
  value: string | null;
  unit?: string | null;
  panel_source?: string;
}

interface CustomerChatDrawerProps {
  scanId: string;
  productName?: string;
  fields?: FieldInput[];
  isOpen: boolean;
  onClose: () => void;
}

export default function CustomerChatDrawer({
  scanId,
  productName = "Product Pack",
  fields = [],
  isOpen,
  onClose,
}: CustomerChatDrawerProps) {
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    {
      sender: "bot",
      text: `Hello! Ask me anything about the scanned labels and ingredients for "${productName}". Every answer is cited directly to an extracted label field.`,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    },
  ]);

  useEffect(() => {
    setMessages([
      {
        sender: "bot",
        text: `Hello! Ask me anything about the scanned labels and ingredients for "${productName}". Every answer is cited directly to an extracted label field.`,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      },
    ]);
  }, [scanId, productName]);

  if (!isOpen) return null;

  async function handleSend(queryText?: string) {
    const textToSend = queryText || input;
    if (!textToSend.trim() || loading) return;

    const userMsg: Message = {
      sender: "user",
      text: textToSend,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);

    try {
      let fallbackFields = fields;
      if (fallbackFields.length === 0 && typeof window !== "undefined") {
        try {
          const raw = localStorage.getItem(scanCacheKey(scanId));
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed?.extraction?.fields)) {
              fallbackFields = parsed.extraction.fields;
            }
          }
        } catch {}
      }

      const res = await fetch(`/api/scans/${scanId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: textToSend,
          productName,
          fields: fallbackFields,
        }),
      });

      if (!res.ok) throw new Error("Chat request failed");
      const data = await res.json();

      const botMsg: Message = {
        sender: "bot",
        text: data.reply,
        citations: data.citations,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch {
      const evidence=readEvidence(fields.map((f,index)=>({...f,id:`local-${index}`,unit:f.unit??null,confidence:null,status:"uncertain"})),productName).evidence;
      const answer=answerLabelQuestion(textToSend,evidence);
      setMessages(prev=>[...prev,{sender:"bot",text:answer.answer,citations:answer.citations.map(c=>({fieldKey:c.key,panel:"Captured label",snippet:c.value})),timestamp:new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}]);
    } finally {
      setLoading(false);
    }
  }

  const suggestedQuestions = [
    "Does this contain palm oil?",
    "How much sugar in teaspoons?",
    "What is the sodium content?",
    "Are there any allergens?",
  ];

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-slate-900/30 backdrop-blur-sm flex justify-end transition-opacity">
      <div className="w-full max-w-md bg-white h-full shadow-2xl flex flex-col justify-between border-l border-slate-200">
        {/* Light Mode Header */}
        <div className="p-4 bg-white text-slate-900 flex items-center justify-between border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold flex items-center gap-1.5 text-slate-900">
                <span>LabelLens Grounded Q&amp;A</span>
                <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded-full font-mono">
                  Grounded
                </span>
              </h2>
              <p className="text-xs text-slate-500 truncate max-w-[220px]">{productName}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close assistant drawer"
            className="text-slate-400 hover:text-slate-800 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Notice banner */}
        <div className="bg-amber-50 border-b border-amber-200 px-3 py-2 flex items-center gap-2 text-xs text-amber-900">
          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
          <span>Factual label citations only. Not medical diagnosis or legal certification.</span>
        </div>

        {/* Message stream */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-slate-50/40">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`flex flex-col ${m.sender === "user" ? "items-end" : "items-start"}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm shadow-sm ${
                  m.sender === "user"
                    ? "bg-emerald-600 text-white rounded-br-sm"
                    : "bg-white text-slate-900 rounded-bl-sm border border-slate-200"
                }`}
              >
                <p className="whitespace-pre-wrap leading-relaxed">{m.text}</p>

                {m.citations && m.citations.length > 0 && (
                  <div className="mt-2.5 pt-2 border-t border-slate-200 space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <Bookmark className="w-3 h-3 text-emerald-600" />
                      Traceable Label Citations:
                    </span>
                    {m.citations.map((c, i) => (
                      <div
                        key={i}
                        className="text-[11px] bg-slate-50 rounded p-1.5 border border-slate-200 text-slate-700 font-mono"
                      >
                        <span className="text-emerald-700 font-semibold">{c.panel}:</span>{" "}
                        <span className="italic">&quot;{c.snippet}&quot;</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <span className="text-[10px] text-slate-400 mt-1 px-1">{m.timestamp}</span>
            </div>
          ))}

          {loading && (
            <div className="flex items-center gap-2 text-xs text-slate-500 italic">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
              Consulting label extraction and deterministic math…
            </div>
          )}
        </div>

        {/* Suggestions chips */}
        <div className="p-3 bg-slate-50 border-t border-slate-200 overflow-x-auto whitespace-nowrap flex gap-1.5">
          {suggestedQuestions.map((q, idx) => (
            <button
              key={idx}
              onClick={() => handleSend(q)}
              className="text-xs bg-white hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-300 text-slate-700 border border-slate-200 rounded-full px-2.5 py-1 transition-colors shrink-0"
            >
              {q}
            </button>
          ))}
        </div>

        {/* Input box */}
        <div className="p-3 bg-white border-t border-slate-200 flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSend()}
            placeholder="Ask about ingredients, nutrition, oil..."
            className="flex-1 text-sm bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
          />
          <button
            onClick={() => handleSend()}
            disabled={!input.trim() || loading}
            aria-label="Send question"
            className="p-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl transition-colors"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
