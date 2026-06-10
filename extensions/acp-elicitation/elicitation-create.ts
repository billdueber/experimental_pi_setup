/**
 * Elicitation form rendering using ctx.ui methods.
 *
 * Converts ACP JSON Schema forms into pi's UI abstraction.
 * Works in both TUI and RPC modes (RPC handles JSON-RPC translation).
 *
 * Reference: https://pi.dev/docs/latest/rpc#extension-ui-protocol
 */

import type { ElicitationSchema, PropertySchema } from './schema';
import { getControlType, getSelectOptions, getMultiSelectOptions } from './schema';

interface UIContext {
  ui: {
    select(message: string, options: string[]): Promise<string | undefined>;
    confirm(message: string, description?: string): Promise<boolean>;
    input(message: string, placeholder?: string): Promise<string | undefined>;
    editor(message: string, prefilled?: string): Promise<string | undefined>;
  };
  hasUI: boolean;
}

interface ElicitationResult {
  action: 'accept' | 'decline' | 'cancel';
  content?: Record<string, unknown>;
}

/**
 * Render an elicitation form using ctx.ui methods.
 *
 * Iterates through schema properties and renders appropriate UI controls:
 * - enum/oneOf → select
 * - boolean → confirm
 * - array with enum/anyOf → multi-select (via repeated confirms or select)
 * - string/number/integer → input
 */
export async function renderElicitationForm(
  ctx: UIContext,
  message: string,
  schema: ElicitationSchema
): Promise<ElicitationResult> {
  if (!ctx.hasUI) {
    // No UI available - return decline
    return { action: 'decline' };
  }

  // Show the message first
  ctx.ui.notify(message, 'info');

  const content: Record<string, unknown> = {};
  const required = new Set(schema.required || []);

  for (const [key, prop] of Object.entries(schema.properties)) {
    const value = await renderProperty(ctx, key, prop, required.has(key));
    if (value === undefined && required.has(key)) {
      // Required field was cancelled
      return { action: 'cancel' };
    }
    if (value !== undefined) {
      content[key] = value;
    }
  }

  return { action: 'accept', content };
}

/**
 * Render a single property and return the user's input.
 */
async function renderProperty(
  ctx: UIContext,
  key: string,
  prop: PropertySchema,
  required: boolean
): Promise<unknown> {
  const controlType = getControlType(prop);
  const label = prop.title || key;
  const description = prop.description ? ` (${prop.description})` : '';
  const suffix = required ? ' *' : '';

  switch (controlType) {
    case 'confirm': {
      const result = await ctx.ui.confirm(`${label}${suffix}`, description || undefined);
      // confirm returns false on cancel - but false is also a valid boolean value
      // We need to distinguish between "user said false" and "user cancelled"
      // For now, treat false as a valid response (the user answered)
      return result;
    }

    case 'select': {
      const options = getSelectOptions(prop);
      const optionLabels = options.map((o) => o.label);
      const result = await ctx.ui.select(`${label}${suffix}`, optionLabels);
      if (result === undefined) return undefined;
      // Find the value对应 by label
      const selected = options.find((o) => o.label === result);
      return selected?.value || result;
    }

    case 'multi-select': {
      const options = getMultiSelectOptions(prop);
      const selected: string[] = [];

      // Render each option as a confirm
      for (const opt of options) {
        const result = await ctx.ui.confirm(
          `${label}: ${opt.label}?`,
          `Select ${opt.label}?`
        );
        if (result) {
          selected.push(opt.value);
        }
      }

      // Validate min/max items
      if (prop.minItems && selected.length < prop.minItems) {
        ctx.ui.notify(`Minimum ${prop.minItems} items required`, 'warning');
        return undefined;
      }
      if (prop.maxItems && selected.length > prop.maxItems) {
        ctx.ui.notify(`Maximum ${prop.maxItems} items allowed`, 'warning');
        return undefined;
      }

      return selected;
    }

    case 'input':
    default: {
      const placeholder = getDefaultPlaceholder(prop);
      let input: string | undefined;

      // Use editor for potentially long text, input for short text
      if (prop.type === 'string' && (prop.maxLength && prop.maxLength > 100)) {
        input = await ctx.ui.editor(`${label}${suffix}`, placeholder);
      } else {
        input = await ctx.ui.input(`${label}${suffix}`, placeholder);
      }

      if (input === undefined) return undefined;

      // Validate and convert
      return validateAndConvert(input, prop);
    }
  }
}

/**
 * Get a placeholder string from property schema.
 */
function getDefaultPlaceholder(prop: PropertySchema): string {
  if (prop.default !== undefined) {
    return `Default: ${prop.default}`;
  }
  if (prop.enum) {
    return `Options: ${prop.enum.join(', ')}`;
  }
  if (prop.minimum !== undefined && prop.maximum !== undefined) {
    return `${prop.minimum} - ${prop.maximum}`;
  }
  return '';
}

/**
 * Validate input string and convert to the correct type.
 */
function validateAndConvert(input: string, prop: PropertySchema): unknown {
  if (input === '') {
    return prop.default;
  }

  switch (prop.type) {
    case 'number': {
      const num = Number(input);
      if (isNaN(num)) {
        throw new Error(`Invalid number: ${input}`);
      }
      if (prop.minimum !== undefined && num < prop.minimum) {
        throw new Error(`Value must be at least ${prop.minimum}`);
      }
      if (prop.maximum !== undefined && num > prop.maximum) {
        throw new Error(`Value must be at most ${prop.maximum}`);
      }
      return num;
    }

    case 'integer': {
      const num = parseInt(input, 10);
      if (isNaN(num)) {
        throw new Error(`Invalid integer: ${input}`);
      }
      if (prop.minimum !== undefined && num < prop.minimum) {
        throw new Error(`Value must be at least ${prop.minimum}`);
      }
      if (prop.maximum !== undefined && num > prop.maximum) {
        throw new Error(`Value must be at most ${prop.maximum}`);
      }
      return num;
    }

    case 'string': {
      // Validate length
      if (prop.minLength !== undefined && input.length < prop.minLength) {
        throw new Error(`Must be at least ${prop.minLength} characters`);
      }
      if (prop.maxLength !== undefined && input.length > prop.maxLength) {
        throw new Error(`Must be at most ${prop.maxLength} characters`);
      }
      // Validate pattern
      if (prop.pattern) {
        const regex = new RegExp(prop.pattern);
        if (!regex.test(input)) {
          throw new Error(`Does not match pattern: ${prop.pattern}`);
        }
      }
      // Validate format
      if (prop.format) {
        validateFormat(input, prop.format);
      }
      return input;
    }

    case 'boolean': {
      const lower = input.toLowerCase();
      if (['true', 'yes', '1', 'on'].includes(lower)) return true;
      if (['false', 'no', '0', 'off'].includes(lower)) return false;
      throw new Error(`Invalid boolean: ${input}`);
    }

    default:
      return input;
  }
}

/**
 * Validate string format.
 */
function validateFormat(value: string, format: string): void {
  switch (format) {
    case 'email': {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(value)) {
        throw new Error('Invalid email address');
      }
      break;
    }
    case 'uri': {
      try {
        new URL(value);
      } catch {
        throw new Error('Invalid URI');
      }
      break;
    }
    case 'date': {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!dateRegex.test(value)) {
        throw new Error('Invalid date format (expected YYYY-MM-DD)');
      }
      break;
    }
    case 'date-time': {
      const dateTimeRegex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
      if (!dateTimeRegex.test(value)) {
        throw new Error('Invalid date-time format (expected ISO 8601)');
      }
      break;
    }
  }
}
