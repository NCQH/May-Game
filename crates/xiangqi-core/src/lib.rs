//! Phase 3 POC: xiangqi legal move generation + perft.
//! The browser bridge is intentionally small (raw wasm export) until the POC gate passes.

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Color {
    Red,
    Black,
}

impl Color {
    fn opposite(self) -> Color {
        match self {
            Color::Red => Color::Black,
            Color::Black => Color::Red,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    King,
    Advisor,
    Elephant,
    Horse,
    Rook,
    Cannon,
    Pawn,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Piece {
    pub color: Color,
    pub kind: Kind,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Move {
    pub from: u8,
    pub to: u8,
}

#[derive(Clone)]
pub struct Board {
    squares: [Option<Piece>; 90],
    pub side: Color,
}

const ROWS: i8 = 10;
const COLS: i8 = 9;

fn idx(row: i8, col: i8) -> Option<u8> {
    if row < 0 || row >= ROWS || col < 0 || col >= COLS {
        None
    } else {
        Some((row * COLS + col) as u8)
    }
}

fn pos(square: u8) -> (i8, i8) {
    ((square / 9) as i8, (square % 9) as i8)
}

fn in_palace(color: Color, row: i8, col: i8) -> bool {
    if !(3..=5).contains(&col) {
        return false;
    }
    match color {
        Color::Red => (7..=9).contains(&row),
        Color::Black => (0..=2).contains(&row),
    }
}

fn on_own_side(color: Color, row: i8) -> bool {
    match color {
        Color::Red => row >= 5,
        Color::Black => row <= 4,
    }
}

impl Board {
    pub fn start() -> Board {
        let layout: Vec<(u8, Piece)> = {
            let mut out: Vec<(u8, Piece)> = Vec::new();
            for (c, kind) in [(0, Kind::Rook), (1, Kind::Horse), (2, Kind::Elephant), (3, Kind::Advisor), (4, Kind::King), (5, Kind::Advisor), (6, Kind::Elephant), (7, Kind::Horse), (8, Kind::Rook)] {
                out.push((idx(0, c).unwrap(), Piece { color: Color::Black, kind }));
                out.push((idx(9, c).unwrap(), Piece { color: Color::Red, kind }));
            }
            out.push((idx(2, 1).unwrap(), Piece { color: Color::Black, kind: Kind::Cannon }));
            out.push((idx(2, 7).unwrap(), Piece { color: Color::Black, kind: Kind::Cannon }));
            out.push((idx(7, 1).unwrap(), Piece { color: Color::Red, kind: Kind::Cannon }));
            out.push((idx(7, 7).unwrap(), Piece { color: Color::Red, kind: Kind::Cannon }));
            for c in [0, 2, 4, 6, 8] {
                out.push((idx(3, c).unwrap(), Piece { color: Color::Black, kind: Kind::Pawn }));
                out.push((idx(6, c).unwrap(), Piece { color: Color::Red, kind: Kind::Pawn }));
            }
            out
        };
        let mut squares = [None; 90];
        for (square, piece) in layout {
            squares[square as usize] = Some(piece);
        }
        Board { squares, side: Color::Red }
    }

    fn at(&self, row: i8, col: i8) -> Option<Piece> {
        idx(row, col).and_then(|square| self.squares[square as usize])
    }

    fn target_ok(&self, color: Color, row: i8, col: i8) -> bool {
        match self.at(row, col) {
            None => true,
            Some(piece) => piece.color != color,
        }
    }

    fn push_if(&self, color: Color, from: u8, row: i8, col: i8, out: &mut Vec<Move>) {
        if let Some(to) = idx(row, col) {
            if self.target_ok(color, row, col) {
                out.push(Move { from, to });
            }
        }
    }

    pub fn pseudo_moves(&self) -> Vec<Move> {
        let mut out = Vec::with_capacity(64);
        for square in 0..90u8 {
            let Some(piece) = self.squares[square as usize] else { continue };
            if piece.color != self.side {
                continue;
            }
            let (row, col) = pos(square);
            match piece.kind {
                Kind::King => {
                    for (dr, dc) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
                        let (r, c) = (row + dr, col + dc);
                        if in_palace(piece.color, r, c) {
                            self.push_if(piece.color, square, r, c, &mut out);
                        }
                    }
                }
                Kind::Advisor => {
                    for (dr, dc) in [(-1, -1), (-1, 1), (1, -1), (1, 1)] {
                        let (r, c) = (row + dr, col + dc);
                        if in_palace(piece.color, r, c) {
                            self.push_if(piece.color, square, r, c, &mut out);
                        }
                    }
                }
                Kind::Elephant => {
                    for (dr, dc) in [(-2, -2), (-2, 2), (2, -2), (2, 2)] {
                        let (r, c) = (row + dr, col + dc);
                        if !on_own_side(piece.color, r) {
                            continue;
                        }
                        if self.at(row + dr / 2, col + dc / 2).is_some() {
                            continue;
                        }
                        self.push_if(piece.color, square, r, c, &mut out);
                    }
                }
                Kind::Horse => {
                    for (dr, dc, lr, lc) in [
                        (-2, -1, -1, 0), (-2, 1, -1, 0), (2, -1, 1, 0), (2, 1, 1, 0),
                        (-1, -2, 0, -1), (1, -2, 0, -1), (-1, 2, 0, 1), (1, 2, 0, 1),
                    ] {
                        if self.at(row + lr, col + lc).is_some() {
                            continue;
                        }
                        self.push_if(piece.color, square, row + dr, col + dc, &mut out);
                    }
                }
                Kind::Rook => {
                    for (dr, dc) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
                        let (mut r, mut c) = (row + dr, col + dc);
                        while let Some(to) = idx(r, c) {
                            match self.squares[to as usize] {
                                None => out.push(Move { from: square, to }),
                                Some(target) => {
                                    if target.color != piece.color {
                                        out.push(Move { from: square, to });
                                    }
                                    break;
                                }
                            }
                            r += dr;
                            c += dc;
                        }
                    }
                }
                Kind::Cannon => {
                    for (dr, dc) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
                        let (mut r, mut c) = (row + dr, col + dc);
                        let mut screen = false;
                        while let Some(to) = idx(r, c) {
                            match self.squares[to as usize] {
                                None => {
                                    if !screen {
                                        out.push(Move { from: square, to });
                                    }
                                }
                                Some(target) => {
                                    if !screen {
                                        screen = true;
                                    } else {
                                        if target.color != piece.color {
                                            out.push(Move { from: square, to });
                                        }
                                        break;
                                    }
                                }
                            }
                            r += dr;
                            c += dc;
                        }
                    }
                }
                Kind::Pawn => {
                    let forward = if piece.color == Color::Red { -1 } else { 1 };
                    self.push_if(piece.color, square, row + forward, col, &mut out);
                    let crossed = if piece.color == Color::Red { row <= 4 } else { row >= 5 };
                    if crossed {
                        self.push_if(piece.color, square, row, col - 1, &mut out);
                        self.push_if(piece.color, square, row, col + 1, &mut out);
                    }
                }
            }
        }
        out
    }

    fn apply(&mut self, mv: Move) -> Option<Piece> {
        let piece = self.squares[mv.from as usize];
        let captured = self.squares[mv.to as usize];
        self.squares[mv.to as usize] = piece;
        self.squares[mv.from as usize] = None;
        self.side = self.side.opposite();
        captured
    }

    fn undo(&mut self, mv: Move, captured: Option<Piece>) {
        self.squares[mv.from as usize] = self.squares[mv.to as usize];
        self.squares[mv.to as usize] = captured;
        self.side = self.side.opposite();
    }

    fn king_square(&self, color: Color) -> Option<u8> {
        (0..90u8).find(|&square| {
            matches!(self.squares[square as usize], Some(piece) if piece.color == color && piece.kind == Kind::King)
        })
    }

    fn kings_face(&self) -> bool {
        let (Some(red), Some(black)) = (self.king_square(Color::Red), self.king_square(Color::Black)) else {
            return false;
        };
        let (red_row, red_col) = pos(red);
        let (black_row, black_col) = pos(black);
        if red_col != black_col {
            return false;
        }
        let (lo, hi) = (red_row.min(black_row) + 1, red_row.max(black_row));
        (lo..hi).all(|row| self.at(row, red_col).is_none())
    }

    pub fn in_check(&self, color: Color) -> bool {
        let Some(king) = self.king_square(color) else {
            return true;
        };
        let mut probe = self.clone();
        probe.side = color.opposite();
        let attacked = probe.pseudo_moves().iter().any(|mv| mv.to == king);
        attacked || self.kings_face()
    }

    pub fn legal_moves(&self) -> Vec<Move> {
        let mut probe = self.clone();
        let side = self.side;
        let mut out = Vec::new();
        for mv in self.pseudo_moves() {
            let captured = probe.apply(mv);
            if !probe.in_check(side) {
                out.push(mv);
            }
            probe.undo(mv, captured);
        }
        out
    }

    pub fn perft(&mut self, depth: u32) -> u64 {
        if depth == 0 {
            return 1;
        }
        let moves = self.legal_moves();
        let mut nodes = 0;
        for mv in moves {
            let captured = self.apply(mv);
            nodes += self.perft(depth - 1);
            self.undo(mv, captured);
        }
        nodes
    }
}

#[no_mangle]
pub extern "C" fn perft(depth: u32) -> u64 {
    let mut board = Board::start();
    board.perft(depth)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn start_perft_matches_javascript_baseline() {
        let mut board = Board::start();
        assert_eq!(board.perft(1), 44);
        assert_eq!(board.perft(2), 1920);
        assert_eq!(board.perft(3), 79666);
    }
}
