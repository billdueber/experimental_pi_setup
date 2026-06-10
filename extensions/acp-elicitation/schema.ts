/**
 * JSON Schema subset validator for ACP Elicitation.
 *
 * Supports only the types and properties defined in the ACP RFD:
 * https://agentclientprotocol.com/rfds/elicitation#supported-schema-types
 */

type SupportedType = 'string' | 'number' | 'integer' | 'boolean' | 'array';

export interface PropertySchema {
  type: SupportedType;
  title?: string;
  description?: string;
  default?: unknown;
  // string
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: 'email' | 'uri' | 'date' | 'date-time';
  // number/integer
  minimum?: number;
  maximum?: number;
  // enum
  enum?: string[];
  oneOf?: { const: string; title: string }[];
  // array (multi-select)
  items?: {
    type: 'string';
    enum?: string[];
    anyOf?: { const: string; title: string }[];
  };
  minItems?: number;
  maxItems?: number;
}

export interface ElicitationSchema {
  type: 'object';
  properties: Record<string, PropertySchema>;
  required?: string[];
}

/**
 * Validate that a schema conforms to the ACP elicitation subset.
 * Throws on invalid schema with descriptive error message.
 */
export function validateSchema(schema: unknown): asserts schema is ElicitationSchema {
  if (!schema || typeof schema !== 'object') {
    throw new Error('Schema must be an object');
  }

  const s = schema as Record<string, unknown>;

  if (s.type !== 'object') {
    throw new Error('Schema type must be "object"');
  }

  if (!s.properties || typeof s.properties !== 'object') {
    throw new Error('Schema must have a "properties" object');
  }

  if (s.required && !Array.isArray(s.required)) {
    throw new Error('Schema "required" must be an array');
  }

  // Validate each property
  for (const [key, prop] of Object.entries(s.properties as Record<string, unknown>)) {
    validateProperty(key, prop);
  }

  // Validate required fields exist in properties
  if (Array.isArray(s.required)) {
    const props = s.properties as Record<string, unknown>;
    for (const field of s.required) {
      if (!(field in props)) {
        throw new Error(`Required field "${field}" not found in properties`);
      }
    }
  }
}

function validateProperty(key: string, prop: unknown): void {
  if (!prop || typeof prop !== 'object') {
    throw new Error(`Property "${key}" must be an object`);
  }

  const p = prop as Record<string, unknown>;
  const validTypes: SupportedType[] = ['string', 'number', 'integer', 'boolean', 'array'];

  if (!validTypes.includes(p.type as SupportedType)) {
    throw new Error(`Property "${key}" has invalid type "${p.type}". Must be one of: ${validTypes.join(', ')}`);
  }

  // Validate format (string only)
  if (p.format) {
    const validFormats = ['email', 'uri', 'date', 'date-time'];
    if (!validFormats.includes(p.format as string)) {
      throw new Error(`Property "${key}" has invalid format "${p.format}". Must be one of: ${validFormats.join(', ')}`);
    }
  }

  // Validate enum/oneOf (must have at least one)
  if (p.enum && !Array.isArray(p.enum)) {
    throw new Error(`Property "${key}" enum must be an array`);
  }

  if (p.oneOf && !Array.isArray(p.oneOf)) {
    throw new Error(`Property "${key}" oneOf must be an array`);
  }

  // Validate array items
  if (p.type === 'array' && p.items) {
    const items = p.items as Record<string, unknown>;
    if (items.type !== 'string') {
      throw new Error(`Property "${key}" array items must have type "string"`);
    }
  }
}

/**
 * Determine the UI control type for a property.
 */
export function getControlType(prop: PropertySchema): 'select' | 'confirm' | 'input' | 'multi-select' {
  // Boolean → confirm
  if (prop.type === 'boolean') {
    return 'confirm';
  }

  // Array with enum/anyOf → multi-select
  if (prop.type === 'array' && prop.items) {
    if (prop.items.enum || prop.items.anyOf) {
      return 'multi-select';
    }
  }

  // Enum or oneOf → select
  if (prop.enum || prop.oneOf) {
    return 'select';
  }

  // Everything else → input
  return 'input';
}

/**
 * Get select options from enum or oneOf.
 */
export function getSelectOptions(prop: PropertySchema): { value: string; label: string }[] {
  if (prop.enum) {
    return prop.enum.map((v) => ({ value: v, label: v }));
  }

  if (prop.oneOf) {
    return prop.oneOf.map((o) => ({ value: o.const, label: o.title }));
  }

  return [];
}

/**
 * Get multi-select options from array items.
 */
export function getMultiSelectOptions(prop: PropertySchema): { value: string; label: string }[] {
  if (!prop.items) return [];

  if (prop.items.enum) {
    return prop.items.enum.map((v) => ({ value: v, label: v }));
  }

  if (prop.items.anyOf) {
    return prop.items.anyOf.map((o) => ({ value: o.const, label: o.title }));
  }

  return [];
}
