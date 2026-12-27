// What some packages on oj.uz lack, written by hand from the statements. Used only where the package itself has nothing.

/** Files that a package needs, by the file that asks for them. */
export const FORGOTTEN = {
  // CEOI 2008
  'snakelib.c': ['snakelib.h', `// CF Practice: this file is missing in the attachment, so it was written from the statement.
#ifndef SNAKELIB_H
#define SNAKELIB_H
#define MAXN 12121
#define MAXLEN 12122
#define MAXSPEED 10
#define MAXCALL1 13
#define MAXCALL2 42

int get_speed();
void ask_snake(int U1, int U2, char *A1, char *A2);
void tell_length(int L);
#endif
`],
};

/** The function to fill in where the statement names a grader that oj.uz does not offer. Such code can be submitted but not run here. */
export const WITHOUT_GRADER = {
  CEOI16_icc: '#include "icc.h"\n\nvoid run(int N) {\n\n}\n',
};

/** The examples of statements that show them as calls or as a picture, in the way that the sample grader reads them. */
export const EXAMPLES = {
  CEOI06_meandian: [['10\n100 500 200 400 250 300 350 600 550 410\n']],
  CEOI12_highway: [['40\n']],
  CEOI13_treasure2: [['2\n01\n11\n']],
  // This one has no statement: N, the number of cases, then x, y and q of each.
  CEOI14_question_grader: [['4 3\n1 2 1\n4 3 3\n2 3 3\n']],
  CEOI18_tri: [['6\n1 1\n4 3\n2 2\n1 4\n5 1\n3 2\n', '4\n']],
  CEOI23_avoid: [['75 20 13 37\n']],
  CEOI23_incursion: [['3 1\n1 2\n2 3\n3\n']],
  CEOI23_light: [['4\n3\n-2\n2\n3\n']],
  CEOI25_boardgames: [['5 3\n0 1\n1 4\n3 4\n', '3\n2 1 2\n'], ['7 6\n0 1\n4 5\n2 4\n1 5\n2 5\n3 6\n', '5\n2 1 1 2 1\n']],
  CEOI25_equalmex: [['10 2\n1 1 2 2 3 3 1 2 3 4\n0 5\n0 8\n', '1\n2\n']],
  CEOI25_highest: [['7\n2 3 1 1 1 1 2\n3 4 1 2 1 2 2\n3\n0 4\n0 5\n0 6\n', '2\n3\n4\n'],
    ['10\n1 1 1 2 3 2 1 1 2 3\n2 4 1 4 1 4 1 3 2 3\n5\n3 9\n0 9\n0 7\n0 4\n3 5\n', '3\n5\n4\n3\n1\n']],
  CEOI25_lawnmower: [['3 5 2\n2 10 3\n2 4 6\n', '24\n'], ['4 10 4\n1 2 1 4\n3 2 6 7\n', '17\n']],
  CEOI25_splits: [['3 2\n1 2 3\n2 1 3\n', '4\n']],
  CEOI25_theseus: [['7 7\n3 7\n1 6\n7 6\n2 5\n3 2\n3 6\n6 5\n6 4\n']],
  CEOI26_hunt: [['']], // the library makes up its own tests
  BOI18_homecoming: [['1\n3 2\n40 80 100\n140 0 20\n', '60\n']],
  BOI21_books: [['15 3 42 8\n7 8 9 10 11 12 13 14 15 16 17 18 19 20 21\n']],
  BOI21_swaps: [[`4 50\n1 2 3 4\n${'0 '.repeat(200).trim()}\n`]], // a 0 for each comparison: the museum never swaps
  BOI22_art: [['3\n1 3 2\n']],
  NOI18_citymapping: [['5 500000 1\n3 4 7\n4 1 8\n4 2 1\n5 3 3\n']],
  NOI19_squarerect: [['1 5 25\n2 2 4 4\n']],
  balkan11_cmp: [['']], // the grader tries all numbers by itself
};
