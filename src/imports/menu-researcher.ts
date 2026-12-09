import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { BetaContentBlock, BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { AppConfig } from '../config/config.module';

export const RESEARCHER = Symbol('MenuResearcher');

export interface ResearchInput {
  query: string;
  urls: string[];
  shareName: string;
  currency: string;
}

/** What the model returns; prices are in major units as written on the source. */
export const ResearchedMenuSchema = z.object({
  items: z.array(
    z.object({
      name: z.string(),
      description: z.string().nullable(),
      category: z.string().nullable(),
      price: z.string().nullable().describe('Regular price exactly as written on the source, e.g. "850" or "1.250,00"'),
      currency: z.string().nullable().describe('ISO 4217 code, e.g. RSD'),
      imageUrl: z.string().nullable(),
      sourceUrl: z.string(),
      sourceName: z.string().nullable(),
      confidence: z.enum(['high', 'medium', 'low']),
      warnings: z.array(z.string()),
    }),
  ),
});
export type ResearchedMenu = z.infer<typeof ResearchedMenuSchema>;

export interface MenuResearcher {
  research(input: ResearchInput): Promise<ResearchedMenu>;
}

export class ImportFailedError extends Error {}

const BETAS = ['server-side-fallback-2026-07-01'];
const MAX_CONTINUATIONS = 6;

/**
 * Two calls: (1) Claude researches the menu with server-side web search and web fetch,
 * (2) a call without tools converts the notes into our JSON schema (structured outputs
 * cannot be combined with the citations that web search produces).
 */
@Injectable()
export class ClaudeMenuResearcher implements MenuResearcher {
  private readonly logger = new Logger(ClaudeMenuResearcher.name);
  private client?: Anthropic;

  constructor(private readonly config: AppConfig) {}

  private anthropic(): Anthropic {
    const apiKey = this.config.get('ANTHROPIC_API_KEY');
    if (!apiKey) throw new ImportFailedError('ANTHROPIC_API_KEY is not configured.');
    this.client ??= new Anthropic({ apiKey, timeout: 10 * 60 * 1000 });
    return this.client;
  }

  async research(input: ResearchInput): Promise<ResearchedMenu> {
    const notes = await this.collectNotes(input);
    return this.structure(notes, input);
  }

  private async collectNotes(input: ResearchInput): Promise<string> {
    const model = this.config.get('ANTHROPIC_MODEL');
    const prompt = [
      `Find the current menu (or price list) for: ${input.query}`,
      `It is for a prepaid package called "${input.shareName}". Expected currency: ${input.currency}.`,
      input.urls.length ? `Start with these pages:\n${input.urls.map((u) => `- ${u}`).join('\n')}` : '',
      '',
      'Look at the official website, delivery platforms (e.g. Wolt, Glovo) and social profiles.',
      'Prefer the most recent and most official source. For every item give: name, short description,',
      'category, regular price exactly as written, currency, a direct image URL if one is visible,',
      'and the URL where you found it. When sources disagree on a price, list both and say which you',
      'trust more. Do not invent items or prices; leave a field empty when you cannot find it.',
      'Finish with the complete list of items.',
    ]
      .filter(Boolean)
      .join('\n');

    const messages: BetaMessageParam[] = [{ role: 'user', content: prompt }];
    for (let turn = 0; turn <= MAX_CONTINUATIONS; turn++) {
      const stream = this.anthropic().beta.messages.stream({
        model,
        max_tokens: 64000,
        betas: BETAS,
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'high' },
        tools: [
          { type: 'web_search_20260318', name: 'web_search', max_uses: 8 },
          { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 12 },
        ],
        messages,
      });
      const message = await stream.finalMessage();

      if (message.stop_reason === 'refusal') {
        const why = message.stop_details?.explanation ?? message.stop_details?.category ?? 'no reason given';
        throw new ImportFailedError(`Claude declined the research request (${why}).`);
      }
      if (message.stop_reason === 'pause_turn') {
        // Long server-tool turn: send the partial turn back so the server continues it.
        messages.push({ role: 'assistant', content: message.content });
        continue;
      }
      const text = textOf(message.content);
      if (message.stop_reason === 'max_tokens') {
        this.logger.warn('Menu research hit max_tokens; using the partial answer.');
      }
      if (!text.trim()) throw new ImportFailedError('Claude returned no menu.');
      return text;
    }
    throw new ImportFailedError('Menu research did not finish in time.');
  }

  private async structure(notes: string, input: ResearchInput): Promise<ResearchedMenu> {
    const response = await this.anthropic().beta.messages.parse({
      model: this.config.get('ANTHROPIC_MODEL'),
      max_tokens: 32000,
      betas: BETAS,
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(ResearchedMenuSchema) },
      messages: [
        {
          role: 'user',
          content:
            `Convert these research notes about "${input.query}" into the JSON schema. ` +
            `Keep every item, keep prices as written, use null when a field is unknown, put price ` +
            `conflicts and doubts into warnings, and rate confidence honestly.\n\n<notes>\n${notes}\n</notes>`,
        },
      ],
    });
    if (response.stop_reason === 'refusal') {
      throw new ImportFailedError('Claude declined to structure the menu.');
    }
    if (!response.parsed_output) throw new ImportFailedError('Could not read the menu structure.');
    return response.parsed_output;
  }
}

function textOf(content: BetaContentBlock[]): string {
  return content
    .filter((b): b is Extract<BetaContentBlock, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('');
}
