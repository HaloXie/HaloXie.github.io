title: WAL: Checkpointing
url: https://sqlite.org/wal.html

2.1. Checkpointing

Of course, one wants to eventually transfer all the transactions that
are appended in the WAL file back into the original database. Moving
the WAL file transactions back into the database is called a
"checkpoint".

Another way to think about the difference between rollback and 
write-ahead log is that in the rollback-journal
approach, there are two primitive operations, reading and writing,
whereas with a write-ahead log
there are now three primitive operations: reading, writing, and
checkpointing.

By default, SQLite does a checkpoint automatically when a statement
finishes successfully (when sqlite3_step() returns SQLITE_DONE) and
the WAL file is 1000 pages or larger. (The
SQLITE_DEFAULT_WAL_AUTOCHECKPOINT compile-time option can be used to
specify a different threshold WAL file size.) Applications using WAL
normally do not have to do anything in order for these checkpoints to
occur. But if they want to, applications can adjust the automatic checkpoint
threshold. Or they can turn off the automatic checkpoints and run 
checkpoints during idle moments or in a separate thread or process.
