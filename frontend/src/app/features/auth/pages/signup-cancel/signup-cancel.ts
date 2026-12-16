import { Component, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-signup-cancel',
  imports: [RouterLink],
  templateUrl: './signup-cancel.html',
  styleUrl: './signup-cancel.css',
})
export class SignupCancel {}
