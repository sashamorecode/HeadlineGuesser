import sys; sys.path.insert(0,'/tmp/claude-0/vid')
from anim import *
J={
'b1':lambda: slot('b1-slot-watergate-2022',"Ex-Watergate Prosecutor Says Georgia Probe Is The One That Could 'Send Trump To Jail'",'2022-06-20','guess the year before it stops','chiptune'),
'b2':lambda: slot('b2-slot-saturn-ocean',"Saturn moon Enceladus may have salty ocean",'2011-06-23','space headline. what year?','jazz'),
'b3':lambda: slot('b3-slot-gold-strike',"Rich Gold strike in Mexico",'1902-01-25','older or newer than you think?','ragtime'),
'b4':lambda: slot('b4-slot-elon-trump',"Elon Musk Is 'Cautiously Optimistic' After Talking To Trump About Paris Climate Pact",'2017-05-23','elon + trump headline. guess the year','trap'),
'd1':lambda: which('d1-which-gold-silver',("Gold And Silver Yield",'1877-12-18'),("GOLD and Silver Coinage",'1884-02-08'),"which ran first? (this one's hard)",'suspense'),
'd2':lambda: which('d2-which-space',("Mars Reconnaissance Orbiter enters Martian orbit",'2006-03-10'),("Atlantis lands at Kennedy Space Center",'2010-05-27'),'which space headline is older?','lofi_slow'),
'd3':lambda: which('d3-which-true-crime',("Convict Confesses Murder Of Wife Of New Mexico Banker",'1945-11-22'),("Bank Bandits Kill Arizonan, Rob Buck Eye Bank And Escape",'1916-12-06'),'true crime edition. which is older?','trap'),
'c1':lambda: rank('c1-rank-hitler-melania',[("Hitler Proposes Peace Ultimatum",'1939-10-03'),("Melania Trump Gets Trolled For 'I Don't Care' Jacket",'2018-08-04'),("Nixon Role Increased In White House Affairs",'1960-03-20'),("Prince Harry prohibited from going to Iraq",'2007-05-16')],'rank these oldest to newest','funk_up'),
'c2':lambda: rank('c2-rank-history-nerds',[("White powder sent to Church of Scientology locations",'2008-02-01'),("Confederate Veterans Decorate Grave of Union Dead",'1903-06-08'),("iPhone 5 Unveiling, iPad Mini Leaks, And The Return Of iPod",'2012-09-09'),("Edwin Gill May Enter The Race For Governor",'1959-12-25')],'only real history nerds get 4/4','jazz'),
'e1':lambda: frogmeme('f1-frog-labor-strikes',"CANADA SETTLES LABOR STRIKES: New Law Providing for Government Interference",'1907-05-18',"scoop's guess: 2023",'chip_fast','scoop reading this headline','it was 1907'),
'e2':lambda: frogpanic('f2-frog-nuclear-button',"What Kim Jong Un Is Really Saying With His 'Nuclear Button' Threat",'2018-01-02','suspense'),
}
for k in sys.argv[1:]: J[k]()
