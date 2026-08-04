const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type PageCursor = {
  createdAt: string;
  id: string;
};

export class PaginationInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaginationInputError";
  }
}

export function parsePageSize(value: string | null) {
  if (value === null) {
    return DEFAULT_PAGE_SIZE;
  }

  if (!/^\d+$/.test(value)) {
    throw new PaginationInputError("Page size must be a whole number.");
  }

  const pageSize = Number(value);

  if (pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw new PaginationInputError(
      `Page size must be between 1 and ${MAX_PAGE_SIZE}.`,
    );
  }

  return pageSize;
}

export function encodePageCursor(cursor: PageCursor) {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodePageCursor(value: string | null) {
  if (value === null) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    ) as Partial<PageCursor>;

    if (
      typeof decoded.createdAt !== "string" ||
      !Number.isFinite(Date.parse(decoded.createdAt)) ||
      typeof decoded.id !== "string" ||
      !UUID_PATTERN.test(decoded.id)
    ) {
      throw new Error("Invalid cursor fields.");
    }

    return {
      createdAt: decoded.createdAt,
      id: decoded.id,
    };
  } catch {
    throw new PaginationInputError("The pagination cursor is invalid.");
  }
}

export function getBoundedSearchParameter(
  searchParams: URLSearchParams,
  name: string,
  maxLength = 300,
) {
  const value = searchParams.get(name)?.trim() ?? "";

  if (!value) {
    return null;
  }

  if (value.length > maxLength) {
    throw new PaginationInputError(
      `${name} must be ${maxLength} characters or fewer.`,
    );
  }

  return value;
}

export function paginationErrorResponse(error: PaginationInputError) {
  return Response.json(
    { error: error.message, code: "INVALID_PAGINATION" },
    { status: 400 },
  );
}
