package com.tenpearls.contactmanagement.common.exception;

import java.sql.SQLException;

public final class DatabaseConstraintUtils {

    private DatabaseConstraintUtils() {
    }

    public static boolean isUniqueConstraintViolation(Throwable exception) {
        for (Throwable cause = exception; cause != null; cause = cause.getCause()) {
            if (cause instanceof SQLException sqlException) {
                for (SQLException sql = sqlException; sql != null; sql = sql.getNextException()) {
                    if ("23505".equals(sql.getSQLState())
                            || sql.getErrorCode() == 2601
                            || sql.getErrorCode() == 2627) {
                        return true;
                    }
                }
            }
        }
        return false;
    }
}
