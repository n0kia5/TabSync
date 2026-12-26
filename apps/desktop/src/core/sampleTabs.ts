/**
 * Built-in multi-track demo TAB (alphaTex) for instant verification of
 * DAW sync, repeat expansion, time-signature changes (4/4 -> 7/8), and track switching.
 */
export const DEMO_ALPHATEX = `
\\title "Midnight Studio Groove (Demo)"
\\artist "TabSync Reference Session"
\\album "Cubase Sync Check"
\\tempo 120
.
\\track "Lead Guitar" "Gtr 1"
\\staff {score tabs}
\\tuning E4 B3 G3 D3 A2 E2
\\instrument 29
\\section "Intro"
\\ts 4 4
\\ro
:8 0.6{pm} 0.6{pm} 7.5 5.5 0.6{pm} 7.5 8.5{h} 7.5 |
:8 0.6{pm} 0.6{pm} 5.5 3.5 5.5{sl} 7.5 :4 5.5{v} |
:8 0.6{pm} 0.6{pm} 7.5 5.5 7.4{h} 9.4 7.4 5.4 |
\\rc 2
:8 7.5{b (0 4 0)} 5.5 7.5 5.5 :2 7.5{v} |

\\section "A - Chorus Groove"
:8 (0.6 2.5 2.4) 0.6{pm} 0.6{pm} (3.6 5.5 5.4) 0.6{pm} (5.6 7.5 7.4) 0.6{pm} (3.6 5.5 5.4) |
:8 (0.6 2.5 2.4) 0.6{pm} 0.6{pm} (7.6 9.5 9.4) 0.6{pm} (5.6 7.5 7.4) :4 (3.6 5.5 5.4) |
:8 12.1 10.1 12.2{h} 15.2 12.1 10.1 12.2 10.2 |
:4 12.3{b (0 4)} 10.3 :2 12.3{v} |

\\section "B - Odd Meter Bridge (7/8)"
\\ts 7 8
:8 0.6 7.5 0.6 8.5 0.6 10.5 8.5 |
:8 0.6 7.5 0.6 5.5 3.5 5.5 7.5 |
\\ts 4 4
\\section "Outro"
:4 (0.6 2.5 2.4 0.3) (3.6 5.5 5.4) (5.6 7.5 7.4) (7.6 9.5 9.4) |
:1 (0.6 2.5 2.4 0.3 0.2 0.1){lr} |

\\track "Electric Bass" "Bass"
\\staff {tabs}
\\tuning G2 D2 A1 E1
\\instrument 33
\\ts 4 4
\\ro
:8 0.4 0.4 7.3 5.3 0.4 7.3 8.3 7.3 |
:8 0.4 0.4 5.3 3.3 5.3 7.3 :4 5.3 |
:8 0.4 0.4 7.3 5.3 7.2 9.2 7.2 5.2 |
\\rc 2
:4 7.3 5.3 :2 7.3 |
:8 0.4 0.4 0.4 3.4 0.4 5.4 0.4 3.4 |
:8 0.4 0.4 0.4 7.4 0.4 5.4 :4 3.4 |
:4 0.4 3.4 5.4 7.4 |
:2 5.4 3.4 |
\\ts 7 8
:8 0.4 7.3 0.4 8.3 0.4 10.3 8.3 |
:8 0.4 7.3 0.4 5.3 3.3 5.3 7.3 |
\\ts 4 4
:4 0.4 3.4 5.4 7.4 |
:1 0.4 |
`;
