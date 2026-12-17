export type TmdEntityType =
  | 'messageEntityBold'
  | 'messageEntityItalic'
  | 'messageEntityUnderline'
  | 'messageEntityStrike'
  | 'messageEntitySpoiler'
  | 'messageEntityCode'
  | 'messageEntityPre'
  | 'messageEntityTextLink'
  | 'messageEntityTextUrl'
  | 'messageEntityUrl'
  | 'messageEntityEmail'
  | 'messageEntityPhone'
  | 'messageEntityMention'
  | 'messageEntityMentionName'
  | 'messageEntityBlockquote'
  | 'messageEntityExpandableBlockquote';

export interface TmdEntity {
  _: TmdEntityType;
  offset: number;
  length: number;

  url?: string;
  email?: string;
  user_id?: string | number;

  language?: string;
}

export interface TmdParseResult {
  text: string;

  entities: TmdEntity[];

  srcToPlain: number[];
}
