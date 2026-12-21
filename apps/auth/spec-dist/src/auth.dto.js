"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SigninDto = exports.SignupDto = void 0;
const class_validator_1 = require("class-validator");
class SignupDto {
    email;
    password;
    name;
}
exports.SignupDto = SignupDto;
__decorate([
    (0, class_validator_1.IsEmail)()
], SignupDto.prototype, "email", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(8),
    (0, class_validator_1.Matches)(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/, {
        message: "Le mot de passe doit contenir au moins une majuscule, un chiffre et un symbole",
    })
], SignupDto.prototype, "password", void 0);
__decorate([
    (0, class_validator_1.IsString)()
], SignupDto.prototype, "name", void 0);
class SigninDto {
    email;
    password;
}
exports.SigninDto = SigninDto;
__decorate([
    (0, class_validator_1.IsEmail)()
], SigninDto.prototype, "email", void 0);
__decorate([
    (0, class_validator_1.IsString)()
], SigninDto.prototype, "password", void 0);
