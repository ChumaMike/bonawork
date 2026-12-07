//! Which tokens an escrow may hold.
//!
//! A classic SPL token has no extensions and is always allowed. A Token-2022 token is
//! allowed only when every extension on its mint is on the list below. Anything unknown
//! is refused, so a future extension is unsafe until someone has looked at it.

use crate::errors::BonaError;
use anchor_lang::prelude::*;

/// Size of a mint without extensions.
const PLAIN_MINT: usize = 82;
/// With extensions, a mint is padded to the size of a token account. Then comes one byte
/// that says what the account is (1 = mint), and then the extensions: a 2-byte type, a
/// 2-byte length and the value, each little-endian.
const TYPE_BYTE: usize = 165;
const IS_MINT: u8 = 1;

/// 3  mint close authority: only works while no tokens exist
/// 18 metadata pointer
/// 19 token metadata
///
/// Refused on purpose: transfer fee (1), confidential transfer (4), default account state
/// (6), non-transferable (9), interest-bearing (10), permanent delegate (12), transfer
/// hook (14), pausable (26), and everything else.
const ALLOWED: [u16; 3] = [3, 18, 19];

pub fn mint_is_safe(data: &[u8]) -> bool {
    if data.len() == PLAIN_MINT {
        return true;
    }
    if data.get(TYPE_BYTE) != Some(&IS_MINT) {
        return false;
    }
    let mut rest = &data[TYPE_BYTE + 1..];
    // Fewer than 4 bytes cannot hold an extension; only zero padding may remain.
    while rest.len() >= 4 {
        let kind = u16::from_le_bytes([rest[0], rest[1]]);
        if kind == 0 {
            break;
        }
        let end = 4 + usize::from(u16::from_le_bytes([rest[2], rest[3]]));
        if !ALLOWED.contains(&kind) || end > rest.len() {
            return false;
        }
        rest = &rest[end..];
    }
    rest.iter().all(|byte| *byte == 0)
}

pub fn require_safe_mint(mint: &AccountInfo) -> Result<()> {
    require!(mint_is_safe(&mint.try_borrow_data()?), BonaError::UnsafeMint);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::mint_is_safe;

    /// A Token-2022 mint with these extensions: (type, length).
    fn mint(extensions: &[(u16, u16)]) -> Vec<u8> {
        let mut data = vec![0; 165];
        data.push(1);
        for (kind, len) in extensions {
            data.extend(kind.to_le_bytes());
            data.extend(len.to_le_bytes());
            data.extend(vec![7; usize::from(*len)]);
        }
        data
    }

    #[test]
    fn allows_a_classic_mint_and_the_listed_extensions() {
        assert!(mint_is_safe(&[0; 82]));
        // ZARP as read from Solana mainnet on 7 December 2026.
        assert!(mint_is_safe(&mint(&[(3, 32), (18, 64), (19, 197)])));
    }

    #[test]
    fn refuses_every_other_extension_wherever_it_stands() {
        for kind in (1..=40).filter(|k| ![3, 18, 19].contains(k)) {
            assert!(!mint_is_safe(&mint(&[(kind, 8)])));
            assert!(!mint_is_safe(&mint(&[(18, 64), (kind, 0)])));
        }
        // ZARsc as read from Solana mainnet on 7 December 2026.
        assert!(!mint_is_safe(&mint(&[
            (18, 64), (14, 64), (10, 52), (26, 33), (6, 1), (3, 32), (1, 108), (12, 32), (19, 140),
        ])));
    }

    #[test]
    fn refuses_broken_data() {
        assert!(!mint_is_safe(&[]));
        assert!(!mint_is_safe(&[0; 165])); // a token account, not a mint
        let mut cut = mint(&[(18, 64)]);
        cut.truncate(200);
        assert!(!mint_is_safe(&cut));
        // Something hidden after the end marker.
        let mut hidden = mint(&[]);
        hidden.extend([0, 0, 0, 0, 12, 0, 0, 0]);
        assert!(!mint_is_safe(&hidden));
    }
}
