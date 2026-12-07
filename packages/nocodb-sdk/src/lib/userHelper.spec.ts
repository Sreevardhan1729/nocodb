import { hasCurrentUserToken, isCurrentUserToken } from './userHelper';

describe('current user token helpers', () => {
  it('matches the token case-insensitively and ignores whitespace', () => {
    expect(isCurrentUserToken('@me')).toBe(true);
    expect(isCurrentUserToken('@ME')).toBe(true);
    expect(isCurrentUserToken(' @Me ')).toBe(true);
  });

  it('does not match lookalikes or non-strings', () => {
    expect(isCurrentUserToken('foo@me')).toBe(false);
    expect(isCurrentUserToken('me@example.com')).toBe(false);
    expect(isCurrentUserToken(null)).toBe(false);
    expect(isCurrentUserToken(1)).toBe(false);
  });

  it('finds the token as one item of a list only', () => {
    expect(hasCurrentUserToken('us_1,@ME')).toBe(true);
    expect(hasCurrentUserToken('us_1,foo@me')).toBe(false);
    expect(hasCurrentUserToken(undefined)).toBe(false);
  });
});
